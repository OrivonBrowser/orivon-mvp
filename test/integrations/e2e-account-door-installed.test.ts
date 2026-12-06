// A site's own integration that uses an Account the person installed, from real pages in the real shell. The site of test/apps/integrations/onthefly-crypto/
// brings the support of its own coin, and the Account is the fixture of test/apps/integrations/test-account/, which derives the keys of that coin itself and signs a
// digest with them. Once the person picks that Account in the "Account (specific)" question, the support is given the Account's public key at the coin's own path and,
// after the severe sheet, its signature, which the browser checked against that key before the page saw it. While the Account works the sheet offers Cancel, which fails the
// call as a Reject does and tells the Account's page the call is over; a signature it gives after that is never passed on. A hash change of the site's page ends nothing,
// and the page's reload ends the Account's question and closes the sheet.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-account-door-installed.test.ts
import { secp256k1 } from '@noble/curves/secp256k1'
import { hex } from '@scure/base'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { onTheFlyCryptoSiteFiles, ONTHEFLY_CRYPTO_PATH } from '../apps/integrations/onthefly-crypto/site.mjs'
import { testAccountSiteFiles } from '../apps/integrations/test-account/site.mjs'
import { cancelOffered, confirmGone, pressCancel, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { signingLog } from '../support/wallet-send-pays-support.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'
import { callCode, openSite, readAsk, settled, useCode } from './on-the-fly-account-support.js'
import { KEYS_ORIGIN, KEYS_PRINCIPAL, KEYS_SITE, accountState, installFrom, misbehave } from './third-party-account-support.js'
import { waitMissingProviderSheet } from './use-support.js'

const SITE = 'tokensite.eth'
const SITE_ORIGIN = `https://${SITE}`
const SITE_URL = `${SITE_ORIGIN}/`
const OWN_ENTRY = 'Use the site\'s own TOKEN support'
/** The 32 bytes the site's support asks the Account to sign. */
const DIGEST = new Uint8Array(32).fill(7)
const HEX_KEY = /^0[23][0-9a-f]{64}$/
const HEX_SIGNATURE = /^[0-9a-f]{130}$/
const TEN_MINUTES_MS = 10 * 60_000
const TEST_TIMEOUT_MS = QA_TEST_TIMEOUT_MS * 4

let rig: Rig
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  rig = await startRig({ site: await withDeclaredTree(onTheFlyCryptoSiteFiles({ net: true })), keys: await withDeclaredTree(testAccountSiteFiles({ siteCoin: true })) }, {})
  app = await launchPhase(rig, { names: { [SITE]: 'site', [KEYS_SITE]: 'keys' }, owners: ownedByPublisher(SITE, KEYS_SITE), env: { ORIVON_DEV_ORIGINS: '1' } })
  chrome = findChrome(app)
  await devGrant(app, grantRequest(KEYS_ORIGIN, manifestOf('app.orivon.integrations.accounts.keys', 'Accounts keys')))
  await stubNativeDialogs(app)
}, 180_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await rig?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The compressed key the support was given, as bytes. */
const bytesOf = (text: string): Uint8Array => hex.decode(text)

/** Whether `signature` (r, s, then the recovery id) is the Account's signature of the digest under `key`: what the browser holds an answer to before the page sees it. */
function holds (signature: string, key: string): boolean {
  const bytes = bytesOf(signature)
  const compact = bytes.slice(0, 64)
  try {
    if (!secp256k1.verify(compact, DIGEST, bytesOf(key), { prehash: false, lowS: true })) return false
    const found = secp256k1.Signature.fromCompact(compact).addRecoveryBit(bytes[64] ?? 2).recoverPublicKey(DIGEST).toRawBytes(true)
    return hex.encode(found) === key
  } catch {
    return false
  }
}

/** The lines the wallet logged of the signatures asked, as their outcomes, from the `from`th. */
const loggedSince = async (from: number): Promise<string[]> => (await signingLog(app)).slice(from).map((line) => line.outcome)

/** What the Account's page did for the site's own coin: each digest it was asked to sign. */
const signedByAccount = async (): Promise<number> => (await accountState(app, KEYS_PRINCIPAL)).siteCoin.asked.length
const toldOver = async (): Promise<number> => (await accountState(app, KEYS_PRINCIPAL)).cancelled.filter((type) => type === 'digest-ecdsa').length

/** Answers the question for a wallet door of the site with the installed Account picked, and Allow on this site. */
async function allowWithInstalledAccount (): Promise<void> {
  const ask = await readAsk(app)
  expect(ask.said.options, JSON.stringify(ask.said.options)).toContain('Fixture Keys')
  const panel = await waitQuestion(app)
  await panel.locator('.q .q-option').filter({ hasText: 'Fixture Keys' }).first().click()
  await answerQuestion(app, 'Allow on this site')
}

/** The page of the site, opened and holding the handle of its own coin, for a visit in which nothing has been granted yet. */
async function enterSite (): Promise<void> {
  await openSite(app, chrome, SITE_URL, { firstVisit: true })
  const first = await useCode(app, SITE_URL, true)
  expect(first?.handles?.[0]).toBeNull()
  const sheet = await readQuestion(await waitMissingProviderSheet(app))
  expect(sheet.options[0]).toBe(OWN_ENTRY)
  await answerQuestion(app, 'Continue')
  const held = await useCode(app, SITE_URL, false)
  expect(held?.handles?.[0]?.functions).toContain('ownKey')
}

/** Starts a signature at the site's own coin and presses Confirm on the sheet, past its guard; the sheet is returned while the Account works. */
async function confirmedSignature (): Promise<Page> {
  await callCode(app, SITE_URL, 'sign')
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  return sheet
}

it('[app:integration-on-the-fly-account-installed] gives a site\'s own coin the public key and the signature of an installed Account the person picked, the signature only after the severe sheet and only when it verifies under that key', async () => {
  const installedStandard = await seam<{ outcome: string }>(app, 'install', SITE_URL, ['token-standard'])
  expect(installedStandard.outcome, JSON.stringify(installedStandard)).toBe('installed')
  const installed = await installFrom(app, KEYS_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  await enterSite()

  await callCode(app, SITE_URL, 'ownKey')
  await allowWithInstalledAccount()
  const own = await settled(app, SITE_URL, 'result')
  const key = own?.result?.value ?? ''
  expect(key, JSON.stringify(own?.result)).toMatch(HEX_KEY)
  expect((await accountState(app, KEYS_PRINCIPAL)).keyReads, 'the installed Account was not asked for the key').toBeGreaterThan(0)

  await callCode(app, SITE_URL, 'sign')
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.headline).toBe('Orivon cannot read what this asks you to sign')
  expect(read.risk).toMatch(/severe/i)
  expect(await signedByAccount(), 'the Account signed before the person confirmed').toBe(0)
  await pressConfirm(sheet)
  const signed = await settled(app, SITE_URL, 'result')
  const signature = signed?.result?.value ?? ''
  expect(signature, JSON.stringify(signed?.result)).toMatch(HEX_SIGNATURE)
  expect(holds(signature, key), 'the signature is not the Account\'s over the digest, under the key the site was given').toBe(true)
  expect(await waitFor(async () => await confirmGone(app), 10_000)).toBe(true)
  const asked = (await accountState(app, KEYS_PRINCIPAL)).siteCoin.asked
  expect(asked).toEqual([{ path: ONTHEFLY_CRYPTO_PATH, payloadType: 'digest-ecdsa', payload: hex.encode(DIGEST), context: {} }])
  expect(await loggedSince(0)).toEqual(['signed'])
  expect(await noNativeDialogs(app)).toEqual([])
}, TEST_TIMEOUT_MS)

it('[app:integration-on-the-fly-account-installed-ends-with-the-call] tells the Account the call is over when the person cancels, and never passes on the signature it gives after that; a hash change of the page ends nothing', async () => {
  await misbehave(app, KEYS_PRINCIPAL, { holdMs: TEN_MINUTES_MS })
  const before = await signedByAccount()
  const logged = (await signingLog(app)).length
  const sheet = await confirmedSignature()
  expect(await waitFor(async () => (await accountState(app, KEYS_PRINCIPAL)).asked.includes('digest-ecdsa'), 30_000), 'the Account was never asked').toBe(true)
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)

  // The same document: a hash change and the step back are not the page leaving, so the call and the Account's question stand.
  await pageValue(app, SITE_URL, 'location.hash = "#still-here"; 1')
  await delay(ABSENCE_SETTLE_MS)
  expect(await toldOver(), 'a hash change told the Account the call is over').toBe(0)
  expect(await cancelOffered(sheet), 'a hash change took the sheet away').toBe(true)
  await pageValue(app, `${SITE_URL}#still-here`, 'history.back(); 1')
  expect(await waitFor(async () => await pageValue(app, SITE_URL, '1') === 1, 10_000), 'the page did not step back to its address').toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(await toldOver(), 'a step back in the page\'s history told the Account the call is over').toBe(0)
  expect(await cancelOffered(sheet), 'a step back in the page\'s history took the sheet away').toBe(true)

  await pressCancel(sheet)
  const cancelled = await settled(app, SITE_URL, 'result')
  expect(cancelled?.result?.value, JSON.stringify(cancelled?.result)).toBe('error:denied')
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await waitFor(async () => await toldOver() === 1, 20_000), 'the Account was never told the call is over').toBe(true)
  // Told, the Account goes on and signs for real: that answer comes after the page was refused, and is the browser's to drop.
  expect(await waitFor(async () => await signedByAccount() === before + 1, 20_000), 'the Account did not sign after the call was over').toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(await loggedSince(logged), 'a signature that came after Cancel was logged as signed').toEqual(['rejected'])
  expect(await questionGone(app) && await confirmGone(app)).toBe(true)
  await misbehave(app, KEYS_PRINCIPAL, { holdMs: 0 })
}, TEST_TIMEOUT_MS)

it('[app:integration-on-the-fly-account-installed-ends-with-the-call] [app:page-leaving-ends-the-calls-it-made] ends the Account\'s question and closes the sheet when the page reloads, and the new document is asked nothing it did not ask', async () => {
  await misbehave(app, KEYS_PRINCIPAL, { holdMs: TEN_MINUTES_MS })
  const told = await toldOver()
  const logged = (await signingLog(app)).length
  const sheet = await confirmedSignature()
  expect(await waitFor(async () => await cancelOffered(sheet), 30_000), 'the sheet does not offer Cancel while the Account works').toBe(true)

  await pageValue(app, SITE_URL, 'location.reload(); 1')
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet stayed after the page that asked left').toBe(true)
  expect(await waitFor(async () => await toldOver() === told + 1, 20_000), 'the Account was never told the page left').toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(await loggedSince(logged), 'a call of the page that left was logged as signed').not.toContain('signed')
  await misbehave(app, KEYS_PRINCIPAL, { holdMs: 0 })

  // The grant is the site's, not the document's: the page that replaced it is given the key with no question, and a question of the page before it is not waiting for it.
  expect(await waitFor(async () => await pageValue(app, SITE_URL, 'typeof window.__state === "object"') === true, 30_000)).toBe(true)
  const held = await useCode(app, SITE_URL, false)
  expect(held?.handles?.[0]?.functions).toContain('ownKey')
  await callCode(app, SITE_URL, 'ownKey')
  const again = await settled(app, SITE_URL, 'result')
  expect(again?.result?.value, JSON.stringify(again?.result)).toMatch(HEX_KEY)
  expect(await questionGone(app) && await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, TEST_TIMEOUT_MS)
