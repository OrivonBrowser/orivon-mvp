// `window.nostr` (NIP-07) and `orivon.id.requestIdentity` as the wallet package's Nostr Crypto answers them, from a real page in the real shell. The Account holds the
// published BIP-39 test phrase, so the key is the NIP-06 key a wallet vector knows. Connecting asks the ordinary code question, every signature and every NIP-44 call
// draws the confirmation sheet with the event read by the Crypto, and the identity handle shares its rows with the provider, so one switch on the site's page ends both.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-nostr-provider-signing.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, waitQuestion } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { delay } from '../../../../test/support/smoke-helpers.mjs'
import { allowOnThisSite } from '../../../../test/integrations/ethereum-support.js'
import { checkSigned, DECLINED, EVENT, nostr, OWN_KEY, refused } from '../../../../test/integrations/nostr-support.js'
import type { Where } from '../../../../test/integrations/nostr-support.js'
import { hostOf, identity, launchNostrRig, OTHER_KEY } from '../../../../test/integrations/nostr-provider-support.js'
import type { NostrRig } from '../../../../test/integrations/nostr-provider-support.js'
import { closeSiteInfo, openSiteInfo, readUses } from '../../../../test/integrations/use-support.js'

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
const connect = async (where: Where, path: string, ...args: readonly unknown[]): ReturnType<NostrRig['connect']> => await rig.connect(where, path, ...args)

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
