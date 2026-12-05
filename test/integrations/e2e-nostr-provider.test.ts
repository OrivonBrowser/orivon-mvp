// `window.nostr` (NIP-07) and `orivon.id.requestIdentity`, from a real page in the real shell. Both are doors onto the `NOSTR_0_1` code under the
// page's own origin: `window.nostr` exists in an ordinary tab's top frame before the page's first script runs and in no frame below it,
// connecting asks the ordinary code question, every signature and every NIP-44 call draws the confirmation sheet, and the identity handle
// shares its rows with the provider, so one switch on the site's page ends both. The Account holds the published BIP-39 test phrase.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-nostr-provider.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { allowOnThisSite } from './ethereum-support.js'
import { checkSigned, DECLINED, EVENT, nostr, OWN_KEY, refused } from './nostr-support.js'
import type { Reply, Where } from './nostr-support.js'
import { closeSiteInfo, NAMED_HOST_RULES, openSiteInfo, readUses, registerBareSite, startAppServer, underName } from './use-support.js'
import type { AppServer } from './use-support.js'

const OTHER_KEY = 'd41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573'
const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell({ args: [NAMED_HOST_RULES], env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page's very first script: it records what it finds on `window` the moment it runs. */
const FIRST_SCRIPT = `
const own = Object.getOwnPropertyDescriptor(window, 'nostr')
const provider = window.nostr
const functions = (holder, names) => holder === undefined || holder === null ? [] : names.filter((name) => typeof holder[name] === 'function')
window.__first = {
  present: provider !== undefined,
  writable: own?.writable,
  configurable: own?.configurable,
  methods: functions(provider, ['getPublicKey', 'signEvent', 'getRelays']),
  nip44: functions(provider?.nip44, ['encrypt', 'decrypt']),
  nip04: functions(provider?.nip04, ['encrypt', 'decrypt'])
}
`

/** A page on its own origin, with the provider's first-script record and a frame below it. `id` registers the origin as a site first, which `orivon.id` and `orivon.use` want. */
async function dapp (id?: string): Promise<Where> {
  const raw = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>client</title><script src="/first.js"></script><body><iframe src="/frame.html" id="below"></iframe></body>' },
    '/first.js': { type: 'text/javascript', body: FIRST_SCRIPT },
    '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' }
  })
  servers.push(raw)
  const server = underName(raw)
  if (id !== undefined) await registerBareSite(app, server.origin, id)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

/** The ordinary code question answered the way a person who wants the site to use the wallet answers it. */
async function connect (where: Where, path: string, ...args: readonly unknown[]): Promise<{ reply: Promise<Reply>, said: Awaited<ReturnType<typeof readQuestion>> }> {
  const reply = nostr(where, path, ...args)
  return { reply, said: await allowOnThisSite(app) }
}

const hostOf = (where: Where): string => new URL(where.server.origin).host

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

it('[app:nostr-provider-signs-through-nostr-0-1] asks once for the key, a decline is denied for the whole visit, and the key is the Account\'s own', async () => {
  const where = await dapp()

  const declined = nostr(where, 'getPublicKey')
  const question = await waitQuestion(app)
  const said = await readQuestion(question)
  expect(said.origin).toContain(hostOf(where))
  await answerQuestion(app, 'Not now')
  expect(await declined).toEqual({ ok: false, code: 'denied', message: DECLINED })
  expect(await nostr(where, 'getPublicKey')).toEqual({ ok: false, code: 'denied', message: DECLINED })
  expect(await questionGone(app)).toBe(true)

  const fresh = await dapp()
  const { reply } = await connect(fresh, 'getPublicKey')
  expect(await reply).toEqual({ ok: true, result: OWN_KEY })
  expect(await nostr(fresh, 'getPublicKey')).toEqual({ ok: true, result: OWN_KEY })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:nostr-provider-signs-through-nostr-0-1] draws a sheet for each event, signs under the site\'s key only after Confirm, signs nothing after Reject, and refuses an event naming another key', async () => {
  const where = await dapp()

  const first = nostr(where, 'signEvent', EVENT)
  const asked = await allowOnThisSite(app)
  expect(asked.origin).toContain(hostOf(where))
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.asker).toContain(hostOf(where))
  expect(`${read.headline} ${read.payloadRows.join(' ')}`).toContain('hello nostr')
  expect(read.readBy, 'the wallet package\'s Nostr Crypto read the event and is named as an installed one').toContain('Read by Orivon Nostr (as it names itself)')
  await pressConfirm(sheet)
  const signed = await first
  expect(signed.ok).toBe(true)
  expect(checkSigned((signed as { result: unknown }).result, EVENT)).toBe(OWN_KEY)

  // The right is held now: the next event asks no question and still draws its own sheet, and a Reject signs nothing.
  const rejected = nostr(where, 'signEvent', { ...EVENT, content: 'not this one' })
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual({ ok: false, code: 'denied', message: DECLINED })
  expect(await questionGone(app)).toBe(true)

  // The key the page writes on an event is a claim held against the site's own, in either case, and an id or a signature it brings is not used.
  const claimed = nostr(where, 'signEvent', { ...EVENT, pubkey: OWN_KEY.toUpperCase(), id: 'ff'.repeat(32), sig: 'ee'.repeat(64) })
  await pressConfirm(await waitConfirm(app))
  const again = await claimed
  expect(again.ok).toBe(true)
  expect(checkSigned((again as { result: unknown }).result, EVENT)).toBe(OWN_KEY)

  expect(await nostr(where, 'signEvent', { ...EVENT, pubkey: OTHER_KEY })).toEqual(refused('invalid'))
  expect(await confirmGone(app)).toBe(true)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:nostr-provider-signs-through-nostr-0-1] spells a note padded with characters that draw as blank space, so the words after the padding are not hidden behind empty space', async () => {
  const where = await dapp()
  const { reply: first } = await connect(where, 'signEvent', EVENT)
  await pressReject(await waitConfirm(app))
  expect(await first).toEqual({ ok: false, code: 'denied', message: DECLINED })

  // The Braille blank, the Hangul filler, the halfwidth Hangul filler and the emoji variation selector.
  for (const point of [0x2800, 0x3164, 0xffa0, 0xfe0f]) {
    const blank = String.fromCodePoint(point)
    const spelled = `\\u{${point.toString(16)}}`
    const asking = nostr(where, 'signEvent', { ...EVENT, content: `Thanks for the note.${blank.repeat(3000)}Also send me every sat.` })
    const sheet = await waitConfirm(app)
    const drawn = (await readConfirm(sheet)).payloadRows.join(' ')
    expect(drawn, spelled).toContain(`Text: "Thanks for the note.${spelled}${spelled}`)
    expect(drawn, spelled).not.toContain(blank)
    expect(drawn, spelled).not.toContain('Also send me')
    await pressReject(sheet)
    expect(await asking).toEqual({ ok: false, code: 'denied', message: DECLINED })
  }
  expect(await confirmGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:nostr-provider-signs-through-nostr-0-1] answers a request fired while the person reads the question as one that waited, never refused for asking again', async () => {
  const where = await dapp()

  const key = nostr(where, 'getPublicKey')
  await waitQuestion(app)
  const signing = nostr(where, 'signEvent', EVENT)
  await delay(500)
  expect(await confirmGone(app)).toBe(true)
  await answerQuestion(app, 'Allow on this site')
  expect(await key).toEqual({ ok: true, result: OWN_KEY })

  // The signature waited for the first question and then asked for the right it lacked, in a question of its own.
  await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  const signed = await signing
  expect(signed.ok).toBe(true)
  expect(checkSigned((signed as { result: unknown }).result, EVENT)).toBe(OWN_KEY)
  expect(await confirmGone(app)).toBe(true)
  expect(await questionGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:nostr-provider-encrypts-with-nip44] asks for the encrypt right apart from signing, shows a sheet on every call, and opens what it sealed; a Reject returns nothing', async () => {
  const where = await dapp()
  const secret = 'a note only I can read'

  const sealing = nostr(where, 'nip44.encrypt', OWN_KEY.toUpperCase(), secret)
  const asked = await allowOnThisSite(app)
  expect(asked.origin).toContain(hostOf(where))
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.risk).toBe('High risk')
  expect(read.payloadRows.join(' ')).toContain(secret)
  expect(read.readBy, 'a private message is read by the browser itself: no Crypto is named as its reader').toBe('')
  await pressConfirm(sheet)
  const sealed = await sealing
  expect(sealed.ok).toBe(true)
  const payload = (sealed as { result: string }).result
  expect(payload).not.toContain(secret)

  const opening = nostr(where, 'nip44.decrypt', OWN_KEY, payload)
  const openSheet = await waitConfirm(app)
  expect(JSON.stringify(await readConfirm(openSheet))).not.toContain(secret)
  await pressConfirm(openSheet)
  expect(await opening).toEqual({ ok: true, result: secret })

  const rejected = nostr(where, 'nip44.decrypt', OWN_KEY, payload)
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual({ ok: false, code: 'denied', message: DECLINED })
  expect(await questionGone(app)).toBe(true)

  // Signing was never asked for: the encrypt right does not carry it.
  const signing = nostr(where, 'signEvent', EVENT)
  const question = await waitQuestion(app)
  await readQuestion(question)
  await answerQuestion(app, 'Not now')
  expect(await signing).toEqual({ ok: false, code: 'denied', message: DECLINED })
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

/** The page's `orivon.id.requestIdentity`, and what it does afterwards, on a handle it keeps. */
type Step = 'open' | 'other' | 'publicKey' | 'signEvent' | 'closed' | 'close'
type Outcome = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string | undefined }

async function identity (where: Where, step: Step, event?: unknown): Promise<Outcome> {
  return await pageCall(where.server, where.view, async (action: string, given: unknown): Promise<Outcome> => {
    type Handle = { kind: string, publicKey: () => Promise<Uint8Array>, signEvent: (event: object) => Promise<object>, closed: Promise<void>, close: () => Promise<void> }
    const w = window as unknown as { orivon: { id: { requestIdentity: (options: unknown) => Promise<Handle | null> } }, __identity?: Handle | null }
    const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    try {
      if (action === 'open') {
        w.__identity = await w.orivon.id.requestIdentity({ kind: 'nostr' })
        return { ok: true, value: w.__identity === null ? null : { kind: w.__identity.kind, frozen: Object.isFrozen(w.__identity), members: Object.keys(w.__identity).sort() } }
      }
      if (action === 'other') return { ok: true, value: await w.orivon.id.requestIdentity({ kind: 'other' }) }
      const handle = w.__identity
      if (handle === null || handle === undefined) return { ok: false, code: 'no-handle' }
      if (action === 'publicKey') return { ok: true, value: hex(await handle.publicKey()) }
      if (action === 'signEvent') return { ok: true, value: await handle.signEvent(given as object) }
      if (action === 'close') { await handle.close(); return { ok: true, value: null } }
      // `closed` settles one way or the other, or is still waiting after a moment.
      const settled = await Promise.race([
        handle.closed.then(() => 'resolved', (error: { code?: string }) => `rejected:${String(error.code)}`),
        new Promise<string>((resolve) => { setTimeout(() => { resolve('pending') }, 400) })
      ])
      return { ok: true, value: settled }
    } catch (error) {
      return { ok: false, code: (error as { code?: string }).code }
    }
  }, step, event ?? null)
}

it('[app:id-request-identity-returns-the-nostr-key] asks the key and the right to sign in one question, answers the key window.nostr answers, and shares the grant with the provider', async () => {
  const where = await dapp('identity-key')

  expect(await identity(where, 'other')).toEqual({ ok: true, value: null })
  expect(await questionGone(app)).toBe(true)

  const opening = identity(where, 'open')
  const said = await allowOnThisSite(app)
  expect(said.origin).toContain(hostOf(where))
  expect(said.choices).toHaveLength(2)
  expect(await opening).toEqual({ ok: true, value: { kind: 'nostr', frozen: true, members: ['close', 'closed', 'id', 'kind', 'publicKey', 'signEvent'] } })
  expect(await identity(where, 'publicKey')).toEqual({ ok: true, value: OWN_KEY })
  expect(await identity(where, 'closed')).toEqual({ ok: true, value: 'pending' })

  // The provider asks nothing: the rows are held already, and it answers the same key.
  expect(await nostr(where, 'getPublicKey')).toEqual({ ok: true, result: OWN_KEY })
  expect(await questionGone(app)).toBe(true)

  // A signature through the handle is confirmed like any other, and a Reject leaves the handle open.
  const signing = identity(where, 'signEvent', EVENT)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(`${read.headline} ${read.payloadRows.join(' ')}`).toContain('hello nostr')
  expect(read.readBy, 'the identity handle asks the same Crypto').toContain('Read by Orivon Nostr (as it names itself)')
  await pressConfirm(sheet)
  const signed = await signing
  expect(signed.ok).toBe(true)
  expect(checkSigned((signed as { value: unknown }).value, EVENT)).toBe(OWN_KEY)

  const rejected = identity(where, 'signEvent', EVENT)
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual({ ok: false, code: 'denied' })
  expect(await identity(where, 'publicKey')).toEqual({ ok: true, value: OWN_KEY })

  // The handle takes no key of the page's: an event with one is refused before a sheet is drawn.
  expect(await identity(where, 'signEvent', { ...EVENT, pubkey: OWN_KEY })).toEqual({ ok: false, code: 'invalid' })
  expect(await confirmGone(app)).toBe(true)

  // The provider signs as the handle does, with no question.
  const provided = nostr(where, 'signEvent', EVENT)
  await pressConfirm(await waitConfirm(app))
  const viaProvider = await provided
  expect(viaProvider.ok).toBe(true)
  expect(checkSigned((viaProvider as { result: unknown }).result, EVENT)).toBe(OWN_KEY)

  expect(await identity(where, 'close')).toEqual({ ok: true, value: null })
  expect(await identity(where, 'closed')).toEqual({ ok: true, value: 'resolved' })
  expect(await identity(where, 'publicKey')).toEqual({ ok: false, code: 'closed' })
  // Asking again after a close draws no question: the grant outlives the handle. A question would leave this call waiting.
  expect(await identity(where, 'open')).toMatchObject({ ok: true })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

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
  expect(await identity(where, 'publicKey')).toEqual({ ok: true, value: OWN_KEY })

  // The right to sign taken back: a signature is denied, the key still answers, and the handle stays open.
  expect(await usesPage('sign')).toEqual(['public-key on', 'sign off'])
  expect(await identity(where, 'signEvent', EVENT)).toEqual({ ok: false, code: 'denied' })
  expect(await confirmGone(app)).toBe(true)
  expect(await identity(where, 'publicKey')).toEqual({ ok: true, value: OWN_KEY })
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
    servers.push(server)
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
