// The passkey spike (dev build only): what a relying party's WebAuthn page meets in this Electron build with no help, and what it
// meets when the dev-only probe (src/preload/surface/webauthn-probe.ts) answers from a software authenticator in main. The
// relying party (test/apps/webauthn-rp/) checks every step of registration and sign-in with WebCrypto, and the spec reads which
// checks ran. The measurements are written up in docs/planning/spike-results/webauthn-account-passkeys.md.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-webauthn-probe.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startWebauthnRp } from '../apps/webauthn-rp/server.mjs'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'

type Rp = Awaited<ReturnType<typeof startWebauthnRp>>

interface Outcome { ok?: boolean, pending?: boolean, name?: string, message?: string, value?: unknown }
interface Registered extends Outcome { verdict: { ok: boolean, failed?: string, checks: Array<{ name: string, ok: boolean }> }, id: string, shape: Record<string, unknown> }
interface SignedIn extends Outcome { verdict: { ok: boolean, failed?: string, checks: Array<{ name: string, ok: boolean }>, user?: string }, id: string, userHandle: string | null, shape: Record<string, unknown> }

/** The shell's hermetic resolver rules plus `localhost`, the one name a plain-http page may use for WebAuthn. */
const RESOLVER = `${HERMETIC_RESOLVER}, EXCLUDE localhost`

const REGISTER_CHECKS = [
  'clientData.type', 'clientData.challenge', 'clientData.origin', 'attestation.fmt-none', 'authData.rpIdHash', 'authData.flags.up',
  'authData.flags.uv', 'authData.flags.at', 'credential.id-matches', 'cose.es256', 'cose.key-imported'
]
const LOGIN_CHECKS = [
  'credential.known', 'clientData.type', 'clientData.challenge', 'clientData.origin', 'authData.rpIdHash', 'authData.flags.up',
  'authData.flags.uv', 'signature', 'signCount.increases'
]

async function start (env: Record<string, string>): Promise<{ app: ElectronApplication, chrome: Page, rp: Rp, page: Page }> {
  const rp = await startWebauthnRp()
  const app = await launchElectron({ appPath: '.', env, args: [RESOLVER] })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  const chrome = findChrome(app)
  const page = await visit(app, chrome, `${rp.origin}/`)
  return { app, chrome, rp, page }
}

const call = async <T>(page: Page, expression: string): Promise<T> => await page.evaluate(expression) as T

describe('the engine with no help', () => {
  let rp: Rp
  let app: ElectronApplication
  let page: Page

  beforeAll(async () => {
    ({ app, rp, page } = await start({}))
  }, QA_TEST_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectron(app)
    await rp.close()
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('reports no platform authenticator, serves no passkey registration, and never offers an account to choose from', async () => {
    await app.evaluate(({ app: electronApp, session }) => {
      const seen = { fired: 0 }
      ;(globalThis as Record<string, unknown>)['__selectWebauthnAccountSeen'] = seen
      const listen = (target: Electron.Session): void => { target.on('select-webauthn-account', (_event, _details, callback) => { seen.fired += 1; callback() }) }
      listen(session.defaultSession)
      electronApp.on('session-created', listen)
    })
    const capabilities = await call<Record<string, unknown>>(page, 'window.rp.capabilities()')
    const registration = await call<Outcome>(page, 'window.rp.register("alice", 4000)')
    // The engine still holds the create above; a reload ends it so the get reaches the engine's own authenticator code.
    await page.reload()
    const login = await call<Outcome>(page, 'window.rp.login(4000)')
    const fired = await app.evaluate(() => (globalThis as unknown as Record<string, { fired: number }>)['__selectWebauthnAccountSeen']?.fired)
    // Recorded in docs/planning/spike-results/webauthn-account-passkeys.md.
    console.info('engine baseline', JSON.stringify({ capabilities, registration, login, selectWebauthnAccountFired: fired }))

    expect(capabilities['secure']).toBe(true)
    expect(capabilities['userVerifyingPlatform']).toEqual({ ok: true, value: false })
    expect(registration.ok).not.toBe(true)
    expect(login.ok).not.toBe(true)
    expect(rp.log.filter((entry) => entry['ok'] === true)).toEqual([])
    expect(fired).toBe(0)
  }, QA_TEST_TIMEOUT_MS)
})

describe('the probe', () => {
  let rp: Rp
  let app: ElectronApplication
  let page: Page

  beforeAll(async () => {
    ({ app, rp, page } = await start({ ORIVON_DEV_WEBAUTHN_PROBE: '1' }))
  }, QA_TEST_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectron(app)
    await rp.close()
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  const credentials = async (): Promise<Array<{ rpId: string, userName: string, signCount: number }>> =>
    await app.evaluate(() => globalThis.__orivonDevWebauthnProbe?.credentials().map((entry) => ({ rpId: entry.rpId, userName: entry.userName, signCount: entry.signCount })) ?? [])
  const pending = async (): Promise<number> => await app.evaluate(() => globalThis.__orivonDevWebauthnProbe?.pending() ?? -1)
  const choose = async (): Promise<boolean> => await app.evaluate(() => globalThis.__orivonDevWebauthnProbe?.choose() ?? false)

  it('answers the availability checks the way a device with a passkey store does', async () => {
    expect(await call<boolean>(page, 'window[Symbol.for("__orivonDevWebauthnShim")] === true')).toBe(true)
    const capabilities = await call<Record<string, unknown>>(page, 'window.rp.capabilities()')
    expect(capabilities['userVerifyingPlatform']).toEqual({ ok: true, value: true })
    expect(capabilities['conditionalMediation']).toEqual({ ok: true, value: true })
    console.info('probe capabilities', JSON.stringify(capabilities))
  }, QA_TEST_TIMEOUT_MS)

  it('registers a passkey that the relying party accepts, with every check it makes passing', async () => {
    const registered = await call<Registered>(page, 'window.rp.register("alice")')

    expect(registered.ok).toBe(true)
    expect(registered.verdict.failed).toBeUndefined()
    expect(registered.verdict.checks.map((check) => check.name)).toEqual(REGISTER_CHECKS)
    expect(registered.verdict.ok).toBe(true)
    expect(registered.shape).toMatchObject({
      isPublicKeyCredential: true, isAttestationResponse: true, attachment: 'platform', transports: ['internal'], algorithm: -7, publicKeyBytes: 91
    })
    expect(registered.shape['json']).toEqual(['authenticatorAttachment', 'clientExtensionResults', 'id', 'rawId', 'response', 'type'])
    expect(await credentials()).toEqual([{ rpId: 'localhost', userName: 'alice', signCount: 0 }])
  }, QA_TEST_TIMEOUT_MS)

  it('refuses a second registration for a user the site lists as already registered', async () => {
    const again = await call<Outcome>(page, 'window.rp.register("alice")')

    expect(again).toMatchObject({ ok: false, name: 'InvalidStateError' })
    expect(await credentials()).toHaveLength(1)
  }, QA_TEST_TIMEOUT_MS)

  it('signs in with the discoverable passkey and rises its counter on every sign-in, as the relying party checks', async () => {
    const first = await call<SignedIn>(page, 'window.rp.login()')
    const second = await call<SignedIn>(page, 'window.rp.login()')

    for (const login of [first, second]) {
      expect(login.ok).toBe(true)
      expect(login.verdict.failed).toBeUndefined()
      expect(login.verdict.checks.map((check) => check.name)).toEqual(LOGIN_CHECKS)
      expect(login.verdict.user).toBe('alice')
      expect(login.shape).toEqual({ isPublicKeyCredential: true, isAssertionResponse: true })
      expect(login.userHandle).not.toBeNull()
    }
    expect(rp.log.filter((entry) => entry['ceremony'] === 'login').map((entry) => entry['signCount'])).toEqual([1, 2])
  }, QA_TEST_TIMEOUT_MS)

  it('holds a conditional sign-in until the person picks, answers it then, and ends it when the page aborts', async () => {
    await call<void>(page, 'window.rp.startConditional()')
    expect(await waitFor(async () => await pending() === 1)).toBe(true)
    // Nothing the page does answers it: only the person's pick from the autofill list does.
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(await call<{ state: string }>(page, 'window.rp.conditionalState()')).toEqual({ state: 'pending' })

    expect(await choose()).toBe(true)
    expect(await waitFor(async () => (await call<{ state: string }>(page, 'window.rp.conditionalState()')).state === 'answered')).toBe(true)
    const answered = await call<{ verdict: { ok: boolean, user: string } }>(page, 'window.rp.conditionalState()')
    expect(answered.verdict).toMatchObject({ ok: true, user: 'alice' })
    expect(await pending()).toBe(0)

    await call<void>(page, 'window.rp.startConditional()')
    expect(await waitFor(async () => await pending() === 1)).toBe(true)
    await call<void>(page, 'window.rp.abortConditional()')
    expect(await waitFor(async () => (await call<{ state: string }>(page, 'window.rp.conditionalState()')).state === 'rejected')).toBe(true)
    expect(await call<{ name: string }>(page, 'window.rp.conditionalState()')).toMatchObject({ name: 'AbortError' })
    expect(await waitFor(async () => await pending() === 0)).toBe(true)
  }, QA_TEST_TIMEOUT_MS)

  it('refuses an origin that is an address, as the engine does', async () => {
    const view = await visit(app, findChrome(app), `http://127.0.0.1:${String(rp.port)}/`)
    const refused = await call<Outcome>(view, 'window.rp.register("bob", 4000)')

    expect(refused).toMatchObject({ ok: false, name: 'SecurityError' })
  }, QA_TEST_TIMEOUT_MS)
})
