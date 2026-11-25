// A wallet call that an Account takes its time over, in the real shell. The browser puts no time of its own on it: an installed Account that answers
// more than a minute after the person confirmed (longer than any call that has a deadline may take) gives the page its signature and is not marked
// failing; and while the Account works the sheet offers Cancel (Escape does the same), which refuses the page as Reject does (error 4001 for
// `window.ethereum`), tells the Account's own page that the call is over, and closes the sheet.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-account-waits.test.ts
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { allowOnThisSite, refused, request } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { lifetimeOf } from './lifetime-support.js'
import { KEYS_ORIGIN, KEYS_PRINCIPAL, WAIT_ORIGIN, WAIT_PRINCIPAL, accountState, installFrom, launchAccountRig, misbehave, verifies } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { registerBareSite, startAppServer } from './use-support.js'

/** An Account that answers this long after it was asked: more than the longest call a deadline allows (60 s), with room to read the sheet at 65 s. */
const SLOW_ANSWER_MS = 75_000
const LONGER_THAN_ANY_DEADLINE_MS = 65_000
/** Where the pictures of the sheet go, for reading what the person sees; nothing is written when the variable is not set. */
const SHOTS = process.env['ORIVON_SHOTS_DIR']

const servers: AppServer[] = []
let run: AccountRun
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  run = await launchAccountRig()
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Writes a picture of `sheet` for whoever reads the run; the sheet is an overlay page of its own. */
async function shoot (sheet: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return
  mkdirSync(SHOTS, { recursive: true })
  await sheet.screenshot({ path: join(SHOTS, `${name}.png`) }).catch(() => {})
}

/** Whether the sheet is in the phase that waits for the Account and offers Cancel, with its guard over. */
async function cancelOffered (sheet: Page): Promise<boolean> {
  return await sheet.evaluate(() => document.querySelector('.cs-waiting .cs-cancel') !== null && document.querySelector('.arming') === null).catch(() => false)
}

const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'signed by an Account that takes its time' }

/** What a page call that was started and may still be running tells: whether it ended, and how. */
interface PageCall<T> {
  readonly ended: () => Promise<boolean>
  readonly result: () => Promise<{ readonly ok: true, readonly value: T } | { readonly ok: false, readonly code: string }>
}

let startedInPage = 0

/**
 * Starts `fn` in the page as a script the page loaded itself and returns at once; `result` waits for it as long as the test does. The harness's own page call gives up after
 * 30 seconds, which is shorter than the Account takes here, and a call that ends by its time is exactly what this spec must not do.
 */
async function startInPage<T> (server: AppServer, view: Page, fn: (...args: never[]) => Promise<T>, ...args: readonly unknown[]): Promise<PageCall<T>> {
  const marker = `__accountWaits${String(startedInPage++)}`
  server.setAsPageScript(`(async () => {
    try {
      const fn = (${fn.toString()})
      window['${marker}'] = { ok: true, value: await fn(${args.map((arg) => JSON.stringify(arg)).join(', ')}) }
    } catch (error) {
      window['${marker}'] = { ok: false, code: error && typeof error === 'object' && typeof error.code === 'string' ? error.code : String(error) }
    }
  })()`)
  await view.evaluate(({ url, name }: { url: string, name: string }) => {
    const script = document.createElement('script')
    script.src = `${url}?asPage=${encodeURIComponent(name)}`
    document.head.appendChild(script)
  }, { url: `${server.origin}/__as-page-script.js`, name: marker })
  const read = async (): Promise<unknown> => await view.evaluate((name: string) => (window as unknown as Record<string, unknown>)[name], marker)
  return {
    ended: async () => (await read()) !== undefined,
    result: async () => {
      await view.waitForFunction((name: string) => (window as unknown as Record<string, unknown>)[name] !== undefined, marker, { timeout: SLOW_ANSWER_MS + 60_000, polling: 100 })
      return await read() as Awaited<ReturnType<PageCall<T>['result']>>
    }
  }
}

it('[app:wallet-call-waits-as-long-as-the-account-takes] gives the page the signature of an Account that answers more than a minute after Confirm, with the sheet waiting and offering Cancel all along, and does not mark the Account failing', async () => {
  const installed = await installFrom(app, KEYS_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  await accountState(app, KEYS_PRINCIPAL)

  const server = await startAppServer()
  servers.push(server)
  await registerBareSite(app, server.origin, 'waits-slow')
  const view = await visit(app, chrome, `${server.origin}/`)
  const steps = async (calls: Parameters<typeof runCode>[3]): Promise<CodeRun> => await runCode(server, view, 'NOSTR_0_1', calls, { groups: ['public-key', 'sign'] })

  const connecting = steps([{ fn: 'getPublicKey' }])
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  await question.locator('.q .q-option').filter({ hasText: 'Fixture Keys' }).first().click()
  await answerQuestion(app, 'Allow on this site')
  const key = ((await connecting).steps[0] as { value: { hex: string } }).value.hex

  await misbehave(app, KEYS_PRINCIPAL, { holdMs: SLOW_ANSWER_MS })
  const signing = await startInPage(server, view, async (asked: string, groups: string[], given: unknown) => {
    const orivon = (window as unknown as { orivon: { use: (code: string, options?: unknown) => Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> } }).orivon
    const handle = await orivon.use(asked, { groups })
    if (handle === null) throw new Error('the page was given no handle')
    return await handle['signEvent']?.(given) as { pubkey: string, id: string, sig: string }
  }, 'NOSTR_0_1', ['public-key', 'sign'], event)
  const sheet = await waitConfirm(app)
  expect((await readConfirm(sheet)).payloadRows.join(' ')).toContain('signed by an Account that takes its time')
  await pressConfirm(sheet)
  expect(await waitFor(async () => (await accountState(app, KEYS_PRINCIPAL)).asked.length === 1, 30_000), 'the Account was never asked').toBe(true)
  const asked = Date.now()
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)
  await shoot(sheet, 'account-waits-cancel-at-start')

  await delay(LONGER_THAN_ANY_DEADLINE_MS - (Date.now() - asked))
  expect(await signing.ended(), 'the call ended before the Account answered').toBe(false)
  expect(await cancelOffered(sheet)).toBe(true)
  await shoot(sheet, 'account-waits-cancel-after-a-minute')

  const signed = await signing.result()
  expect(Date.now() - asked).toBeGreaterThanOrEqual(SLOW_ANSWER_MS - 2_000)
  if (!signed.ok) throw new Error(`the page was refused: ${signed.code}`)
  expect(signed.value.pubkey).toBe(key)
  expect(verifies(signed.value.sig, signed.value.id, signed.value.pubkey)).toBe(true)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await lifetimeOf(app, KEYS_PRINCIPAL)).not.toHaveProperty('failing')
  expect((await accountState(app, KEYS_PRINCIPAL)).cancelled).toEqual([])
  await misbehave(app, KEYS_PRINCIPAL, { holdMs: 0 })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS + SLOW_ANSWER_MS)

it('[app:wallet-cancel-while-the-account-works] refuses a dApp\'s personal_sign with 4001 when the person presses Cancel or Escape after Confirm, and the Account\'s page is told the call is over', async () => {
  const installed = await installFrom(app, WAIT_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  await accountState(app, WAIT_PRINCIPAL)
  const server = await startAppServer()
  servers.push(server)
  const dapp: Dapp = { server, view: await visit(app, chrome, `${server.origin}/`) }

  const connecting = request(dapp, 'eth_requestAccounts')
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  await question.locator('.q .q-option').filter({ hasText: 'Fixture Keys' }).first().click()
  await answerQuestion(app, 'Allow on this site')
  const connected = await connecting
  if (!connected.ok) throw new Error(`the dApp was not connected: ${JSON.stringify(connected)}`)
  const [address] = connected.result as string[]
  expect(address).toMatch(/^0x[0-9a-fA-F]{40}$/)

  // An answer that takes ten minutes: only the person's Cancel ends the call here.
  await misbehave(app, WAIT_PRINCIPAL, { holdMs: 10 * 60_000 })
  const signing = request(dapp, 'personal_sign', [`0x${Buffer.from('Log in to the exchange').toString('hex')}`, address])
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  expect((await readConfirm(sheet)).headline).toBe('Sign a message')
  await pressConfirm(sheet)
  expect(await waitFor(async () => (await accountState(app, WAIT_PRINCIPAL)).asked.includes('eth-personal-message'), 30_000), 'the Account was never asked').toBe(true)
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)
  await shoot(sheet, 'account-waits-cancel-personal-sign')

  await sheet.locator('.cs-cancel').click({ timeout: 5_000 })
  expect(await signing).toEqual(refused(4001))
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await waitFor(async () => (await accountState(app, WAIT_PRINCIPAL)).cancelled.includes('eth-personal-message'), 20_000), 'the Account was never told the call is over').toBe(true)

  // The same call again, ended by the key: Escape is the person's Cancel while the Account works, and no longer keeps the sheet on screen.
  const again = request(dapp, 'personal_sign', [`0x${Buffer.from('Log in to the exchange again').toString('hex')}`, address])
  const second = await waitConfirm(app)
  await pressConfirm(second)
  const personalSigns = async (key: 'asked' | 'cancelled'): Promise<number> => (await accountState(app, WAIT_PRINCIPAL))[key].filter((each) => each === 'eth-personal-message').length
  expect(await waitFor(async () => await personalSigns('asked') === 2, 30_000), 'the Account was never asked the second time').toBe(true)
  expect(await waitFor(async () => await cancelOffered(second), 20_000), 'the second sheet does not offer Cancel while the Account works').toBe(true)
  await second.keyboard.press('Escape')
  expect(await again).toEqual(refused(4001))
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await waitFor(async () => await personalSigns('cancelled') === 2, 20_000), 'the Account was never told the second call is over').toBe(true)
  expect(await lifetimeOf(app, WAIT_PRINCIPAL)).not.toHaveProperty('failing')
  await misbehave(app, WAIT_PRINCIPAL, { holdMs: 0 })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
