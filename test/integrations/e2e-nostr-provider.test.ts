// `window.nostr` (NIP-07) and `orivon.id.requestIdentity`, from a real page in the real shell, in what the browser itself decides: `window.nostr` exists in an ordinary
// tab's top frame before the page's first script runs and in no frame below it, NIP-04 and a malformed request are refused before anything is asked or shown, a person who
// declines the identity question denies the provider for the visit, and a window with no Account shows the notice and answers denied only once the person closes it. The identity
// handle a page keeps asks the key and the right to sign in one question, shares its rows with the provider, confirms every signature and follows the switches of the site's page.
// The shell is the fixture wallet: the fixture Account (`test/apps/integrations/test-account/`) answers, and the fixture Nostr Crypto (`test/apps/integrations/crypto-fixture/`)
// is the Crypto that builds, reads and finishes every request. What the wallet package's own Account and Nostr Crypto answer (the NIP-06 key, the decoder's reading, NIP-44)
// is proved in the wallet package's own e2e folder.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-nostr-provider.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { allowOnThisSite } from './ethereum-support.js'
import { NOSTR_CRYPTO_READ_BY, nostrCryptoState } from './nostr-crypto-support.js'
import { checkSigned, DECLINED, EVENT, nostr, refused } from './nostr-support.js'
import type { Where } from './nostr-support.js'
import { hostOf, identity, launchNostrRig, OTHER_KEY } from './nostr-provider-support.js'
import type { NostrRig } from './nostr-provider-support.js'
import { closeSiteInfo, openSiteInfo, readUses, startAppServer } from './use-support.js'

const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'

let rig: NostrRig
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  rig = await launchNostrRig({ fixtures: true })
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

it('[app:id-request-identity-returns-the-nostr-key] asks the key and the right to sign in one question, answers the key window.nostr answers, and shares the grant with the provider', async () => {
  const where = await dapp('identity-key')

  expect(await identity(where, 'other')).toEqual({ ok: true, value: null })
  expect(await questionGone(app)).toBe(true)

  const opening = identity(where, 'open')
  const said = await allowOnThisSite(app)
  expect(said.origin).toContain(hostOf(where))
  expect(said.choices).toHaveLength(2)
  expect(await opening).toEqual({ ok: true, value: { kind: 'nostr', frozen: true, members: ['close', 'closed', 'id', 'kind', 'publicKey', 'signEvent'] } })
  const held = await identity(where, 'publicKey')
  if (!held.ok) throw new Error(`the handle gave no key: ${JSON.stringify(held)}`)
  const key = held.value
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  expect(await identity(where, 'closed')).toEqual({ ok: true, value: 'pending' })

  // The provider asks nothing: the rows are held already, and it answers the same key.
  expect(await nostr(where, 'getPublicKey')).toEqual({ ok: true, result: key })
  expect(await questionGone(app)).toBe(true)

  // A signature through the handle is confirmed like any other, and a Reject leaves the handle open.
  const finishedBefore = (await nostrCryptoState(app)).calls.finish
  const signing = identity(where, 'signEvent', EVENT)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(`${read.headline} ${read.payloadRows.join(' ')}`).toContain('hello nostr')
  expect(read.readBy, 'the identity handle asks the same Crypto, the installed one').toMatch(NOSTR_CRYPTO_READ_BY)
  await pressConfirm(sheet)
  const signed = await signing
  expect(signed.ok).toBe(true)
  expect(checkSigned((signed as { value: unknown }).value, EVENT)).toBe(key)

  const rejected = identity(where, 'signEvent', EVENT)
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual({ ok: false, code: 'denied' })
  expect(await identity(where, 'publicKey')).toEqual({ ok: true, value: key })

  // The handle takes no key of the page's: an event with one is refused before a sheet is drawn.
  expect(await identity(where, 'signEvent', { ...EVENT, pubkey: key })).toEqual({ ok: false, code: 'invalid' })
  expect(await confirmGone(app)).toBe(true)

  // The provider signs as the handle does, with no question.
  const provided = nostr(where, 'signEvent', EVENT)
  await pressConfirm(await waitConfirm(app))
  const viaProvider = await provided
  expect(viaProvider.ok).toBe(true)
  expect(checkSigned((viaProvider as { result: unknown }).result, EVENT)).toBe(key)
  expect((await nostrCryptoState(app)).calls.finish, 'the installed Crypto built the two answers that were confirmed').toBe(finishedBefore + 2)

  expect(await identity(where, 'close')).toEqual({ ok: true, value: null })
  expect(await identity(where, 'closed')).toEqual({ ok: true, value: 'resolved' })
  expect(await identity(where, 'publicKey')).toEqual({ ok: false, code: 'closed' })
  // Asking again after a close draws no question: the grant outlives the handle. A question would leave this call waiting.
  expect(await identity(where, 'open')).toMatchObject({ ok: true })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

/** The `NOSTR_0_1` rows of the site's Uses page, as `group on|off`. */
async function listedRows (popup: Page): Promise<string[]> {
  return (await readUses(popup)).filter((row) => row.code === 'NOSTR_0_1').map((row) => `${row.group} ${row.on ? 'on' : 'off'}`).sort()
}

/** Opens the site's Uses page, optionally turns one `NOSTR_0_1` row off, reads the rows, and closes the popover. */
async function usesPage (switchOff?: string): Promise<string[]> {
  const popup = await openSiteInfo(app, chrome)
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-list')
  if (switchOff !== undefined) {
    await popup.click(`.use-row[data-code="NOSTR_0_1"][data-group="${switchOff}"] .switch`)
    await popup.waitForSelector(`.use-row[data-code="NOSTR_0_1"][data-group="${switchOff}"].off`)
  }
  const rows = await listedRows(popup)
  await closeSiteInfo(app, popup)
  return rows
}

it('[app:id-request-identity-follows-the-site-switch] a switch on the site\'s page ends the identity and the provider together: taking back the right to sign denies a signature and keeps the handle, taking back the key revokes it', async () => {
  const where = await dapp('identity-switch')
  const opening = identity(where, 'open')
  await allowOnThisSite(app)
  expect((await opening).ok).toBe(true)
  const held = await identity(where, 'publicKey')
  if (!held.ok) throw new Error(`the handle gave no key: ${JSON.stringify(held)}`)
  expect(held.value).toMatch(/^[0-9a-f]{64}$/)

  // The right to sign taken back: a signature is denied, the key still answers, and the handle stays open.
  expect(await usesPage('sign')).toEqual(['public-key on', 'sign off'])
  expect(await identity(where, 'signEvent', EVENT)).toEqual({ ok: false, code: 'denied' })
  expect(await confirmGone(app)).toBe(true)
  expect(await identity(where, 'publicKey')).toEqual(held)
  expect(await identity(where, 'closed')).toEqual({ ok: true, value: 'pending' })

  // The key taken back as well: every call and `closed` read the grant as gone, and the provider is asked again.
  // A popover opened afterwards lists what is still held and the key's row, and no longer the right that was taken back before.
  expect(await usesPage('public-key')).toEqual(['public-key off'])
  expect(await identity(where, 'publicKey')).toEqual({ ok: false, code: 'revoked' })
  expect(await identity(where, 'signEvent', EVENT)).toEqual({ ok: false, code: 'revoked' })
  expect(await identity(where, 'closed')).toEqual({ ok: true, value: 'rejected:revoked' })

  const again = nostr(where, 'getPublicKey')
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await again).toEqual({ ok: false, code: 'denied', message: DECLINED })
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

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
