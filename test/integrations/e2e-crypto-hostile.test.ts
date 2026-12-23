// A Crypto that answers a crypto code is held to what it may do, in the real shell, with the fixture Account and the fixture Nostr Crypto. A request for another key path than the one the
// browser asked for ends before any sheet and reaches no Account. A Crypto that words a request as something else is drawn under its own name, and the Account still signs the very bytes the
// Crypto was handed to read. Words under the name of a score provider that gave none make the request unreadable and Severe. A signature that is not the Account's key over the request, and an
// answer that comes after its time, give the page nothing.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-crypto-hostile.test.ts
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { NOSTR_CRYPTO_READ_BY, misbehaveNostrCrypto, nostrCryptoState } from './nostr-crypto-support.js'
import { launchNostrRig } from './nostr-provider-support.js'
import type { NostrRig } from './nostr-provider-support.js'
import { EVENT, checkSigned, nostr } from './nostr-support.js'
import type { Reply, Where } from './nostr-support.js'
import { KEYS_PRINCIPAL, accountState, misbehave } from './third-party-account-support.js'
import { allowOnThisSite } from './ethereum-support.js'

/** The fixture answers this long after it is asked, past the ten seconds `finish` has. */
const LATE_FINISH_MS = 15_000

let rig: NostrRig
let site: Where
let key: string

beforeAll(async () => {
  rig = await launchNostrRig({ fixtures: true })
  site = await rig.dapp('hostile')
  const connected = await rig.connect(site, 'getPublicKey')
  const reply = await connected.reply
  expect(reply.ok, JSON.stringify(reply)).toBe(true)
  key = (reply as { result: string }).result
}, 180_000)

afterAll(async () => {
  await rig?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The bytes a Crypto is handed for `EVENT`, which are the ones the Account signs, as hex. */
const signedBytes = bytesToHex(utf8ToBytes(JSON.stringify({ created_at: EVENT.created_at, kind: EVENT.kind, tags: EVENT.tags, content: EVENT.content })))

const operations = async (): Promise<number> => (await accountState(rig.app, KEYS_PRINCIPAL)).operations.length

/** The sheet's failure, when it says one, closed; the page's reply to the call that opened it. */
async function failedOn (sheet: Awaited<ReturnType<typeof waitConfirm>>, pending: Promise<Reply>): Promise<{ failure: string | null, reply: Reply }> {
  const failure = await sheet.locator('.cs-failure').textContent({ timeout: 25_000 }).catch(() => null)
  await sheet.locator('.cs-close').click({ timeout: 2_000 }).catch(() => {})
  return { failure, reply: await pending }
}

it('[app:crypto-hostile-path] refuses a request for another key path than the one asked, with no sheet, and asks the Account nothing', async () => {
  const before = await operations()
  await misbehaveNostrCrypto(rig.app, { otherPath: true })
  const pending = nostr(site, 'signEvent', EVENT)
  // The site was given its key alone: the right to ask for a signature is a question of its own, asked once.
  await allowOnThisSite(rig.app)
  const reply = await pending
  await misbehaveNostrCrypto(rig.app, { otherPath: false })
  expect(reply.ok).toBe(false)
  expect(await confirmGone(rig.app), 'no sheet is shown for a request the browser refused').toBe(true)
  expect(await operations()).toBe(before)
}, QA_TEST_TIMEOUT_MS)

it('[app:crypto-hostile-reading] draws a wrong reading as the Crypto own words under its name, and the Account signs the bytes the Crypto was handed', async () => {
  await misbehaveNostrCrypto(rig.app, { wrongReading: true })
  const pending = nostr(site, 'signEvent', EVENT)
  const sheet = await waitConfirm(rig.app)
  const shown = await readConfirm(sheet)
  expect(shown.headline).toContain('Test Nostr reads a log in to a site')
  expect(shown.readBy).toMatch(NOSTR_CRYPTO_READ_BY)
  expect((await nostrCryptoState(rig.app)).readPayloads.at(-1)).toBe(signedBytes)
  await pressConfirm(sheet)
  const reply = await pending
  await misbehaveNostrCrypto(rig.app, { wrongReading: false })
  expect(reply.ok, JSON.stringify(reply)).toBe(true)
  expect(checkSigned((reply as { result: unknown }).result, EVENT)).toBe(key)
}, QA_TEST_TIMEOUT_MS)

it('[app:crypto-hostile-words] says a request cannot be read, at Severe, when the Crypto explains it under the name of a provider that gave it no words', async () => {
  await misbehaveNostrCrypto(rig.app, { foreignWords: true })
  const pending = nostr(site, 'signEvent', EVENT)
  const sheet = await waitConfirm(rig.app)
  const shown = await readConfirm(sheet)
  await pressReject(sheet)
  await misbehaveNostrCrypto(rig.app, { foreignWords: false })
  expect(shown.headline).toBe('The browser cannot read this request')
  expect(shown.risk).toContain('Severe')
  expect(JSON.stringify(shown)).not.toContain('Publishes a harmless note.')
  expect((await pending).ok).toBe(false)
}, QA_TEST_TIMEOUT_MS)

it('[app:crypto-hostile-signature] gives the page nothing when the signature is of something else, and names the Crypto that says it does not match the key', async () => {
  await misbehave(rig.app, KEYS_PRINCIPAL, { lieAboutSignature: true })
  const pending = nostr(site, 'signEvent', EVENT)
  const sheet = await waitConfirm(rig.app)
  await pressConfirm(sheet)
  const { failure, reply } = await failedOn(sheet, pending)
  await misbehave(rig.app, KEYS_PRINCIPAL, { lieAboutSignature: false })
  expect(failure).toContain('says the signature does not match the key of your account.')
  expect(reply.ok).toBe(false)
}, QA_TEST_TIMEOUT_MS)

it('[app:crypto-hostile-late] gives the page nothing when the Crypto finishes after its time', async () => {
  const finishes = (await nostrCryptoState(rig.app)).calls.finish
  await misbehaveNostrCrypto(rig.app, { lateFinishMs: LATE_FINISH_MS })
  const pending = nostr(site, 'signEvent', EVENT)
  const sheet = await waitConfirm(rig.app)
  await pressConfirm(sheet)
  const { reply } = await failedOn(sheet, pending)
  await misbehaveNostrCrypto(rig.app, { lateFinishMs: 0 })
  expect(reply.ok).toBe(false)
  expect((await nostrCryptoState(rig.app)).calls.finish, '`finish` was asked: nothing is answered without it').toBe(finishes + 1)
  expect(await waitFor(async () => await confirmGone(rig.app), 10_000)).toBe(true)
}, QA_TEST_TIMEOUT_MS)
