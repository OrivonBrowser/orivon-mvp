// `window.nostr` (NIP-07) and `orivon.id.requestIdentity`, from a real page in the real shell, in what the browser itself decides: `window.nostr` exists in an ordinary
// tab's top frame before the page's first script runs and in no frame below it, NIP-04 and a malformed request are refused before anything is asked or shown, a person who
// declines the identity question denies the provider for the visit, and a window with no Account shows the notice and answers denied only once the person closes it.
// What the Account's Nostr Crypto answers, and how a signature or a NIP-44 call is shown and held, is src/packages/wallet/e2e/e2e-nostr-provider-signing.test.ts.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-nostr-provider.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { DECLINED, EVENT, nostr, refused } from './nostr-support.js'
import type { Where } from './nostr-support.js'
import { identity, launchNostrRig, OTHER_KEY } from './nostr-provider-support.js'
import type { NostrRig } from './nostr-provider-support.js'
import { startAppServer } from './use-support.js'

const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'

let rig: NostrRig
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  rig = await launchNostrRig()
  app = rig.app
  chrome = rig.chrome
}, 120_000)

afterAll(async () => {
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const dapp = async (id?: string): Promise<Where> => await rig.dapp(id)

it('[app:nostr-provider-present-before-first-script] has window.nostr before the first script runs, writable and configurable, with NIP-07 and NIP-44 and no frame below the top frame holding one', async () => {
  const where = await dapp()

  const first = await where.view.evaluate(() => (window as unknown as { __first: unknown }).__first)
  expect(first).toEqual({ present: true, writable: true, configurable: true, methods: ['getPublicKey', 'signEvent', 'getRelays'], nip44: ['encrypt', 'decrypt'], nip04: ['encrypt', 'decrypt'] })

  const below = await where.view.evaluate(() => {
    const inner = (document.getElementById('below') as HTMLIFrameElement).contentWindow as unknown as { nostr?: unknown, orivon?: unknown }
    return { nostr: typeof inner.nostr, orivon: typeof inner.orivon }
  })
  expect(below).toEqual({ nostr: 'undefined', orivon: 'undefined' })

  // No relay is the browser's to name, and a site that reads the empty map sets its own.
  expect(await nostr(where, 'getRelays')).toEqual({ ok: true, result: {} })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:nostr-provider-refuses-nip04] answers unavailable to NIP-04 and invalid to a malformed request before anything is asked or shown', async () => {
  const where = await dapp()

  for (const method of ['nip04.encrypt', 'nip04.decrypt']) {
    const reply = await nostr(where, method, OTHER_KEY, 'text')
    expect(reply, method).toEqual(refused('unavailable'))
    expect((reply as { message: string }).message).toContain('NIP-44')
  }
  expect(await nostr(where, 'signEvent', { ...EVENT, extra: 1 })).toEqual(refused('invalid'))
  expect(await nostr(where, 'signEvent', { ...EVENT, created_at: -1 })).toEqual(refused('invalid'))
  expect(await nostr(where, 'signEvent')).toEqual(refused('invalid'))
  expect(await nostr(where, 'nip44.encrypt', 'npub1abc', 'text')).toEqual(refused('invalid'))
  expect(await nostr(where, 'nip44.decrypt', OTHER_KEY, '')).toEqual(refused('invalid'))
  expect(await questionGone(app)).toBe(true)
  expect(await confirmGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:id-request-identity-returns-the-nostr-key] rejects denied when the person declines, and the provider is declined for the visit without a second question', async () => {
  const where = await dapp('identity-decline')
  const first = identity(where, 'open')
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await first).toEqual({ ok: false, code: 'denied' })
  expect(await questionGone(app)).toBe(true)
  expect(await nostr(where, 'getPublicKey')).toEqual({ ok: false, code: 'denied', message: DECLINED })
  expect(await questionGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:nostr-provider-private-window-shows-notice] shows the notice in a private window with no Account, answers denied only once the person closes it, and joins a second request to the same notice', async () => {
  const launched = await launchShell({ args: ['--orivon-private'] })
  try {
    const privateApp = launched.app
    await stubNativeDialogs(privateApp)
    const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>client</title><body>client</body>' } })
    rig.track(server)
    const view = await visit(privateApp, launched.chrome, `${server.origin}/`)

    const pending = pageCall(server, view, async (): Promise<Array<string | undefined>> => {
      const mark = window as unknown as { __settled?: number, nostr: { getPublicKey: () => Promise<unknown> } }
      mark.__settled = 0
      const ask = async (): Promise<string | undefined> => {
        try { await mark.nostr.getPublicKey(); return 'key' } catch (error) { return (error as { code?: string }).code } finally { mark.__settled = (mark.__settled ?? 0) + 1 }
      }
      return await Promise.all([ask(), ask()])
    })

    const panel = await waitQuestion(privateApp)
    const said = await readQuestion(panel)
    expect(said.message).toBe(PRIVATE_WORDS)
    expect(said.buttons).toEqual(['Close'])
    await delay(1_500)
    expect(await view.evaluate(() => (window as unknown as { __settled?: number }).__settled), 'no answer reaches the page before Close').toBe(0)

    await answerQuestion(privateApp, 'Close')
    expect(await pending).toEqual(['denied', 'denied'])
    expect(await waitFor(async () => await questionGone(privateApp))).toBe(true)
    expect(await noNativeDialogs(privateApp)).toEqual([])
  } finally {
    await closeElectron(launched.app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS * 2)
