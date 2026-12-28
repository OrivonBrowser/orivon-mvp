// `window.webln` in the real shell. Its one working method pays an invoice as a payment: the first `sendPayment` from a site asks the person
// for the right to ask for payments, the payment sheet then shows the invoice's own amount and the ways to pay it, and the page is answered
// the preimage the payment ended with, checked against the invoice's payment hash. Every other method of the standard rejects `not
// supported` and asks nothing. The Boltz API is a mock on loopback; the leg that pays is the test build's fake Lightning leg, which ends with
// a known preimage (a real swap is the regtest spec's, e2e-pay-boltz-regtest.test.ts). The Account holds the published BIP-39 test phrase. From a
// page whose files an unprotected mount served (a `.eth` name loaded through its `content.http` record) the sheet wears the Unprotected mark and
// takes two presses.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-webln.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { PRIVATE_WINDOW_WORDS } from '../../src/main/wallet/wallet-notice.js'
import { confirmGone, pressConfirm, pressConfirmOnce, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { readShield } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { startRecordServer } from '../web3/record-server-support.js'
import { invoiceOf, INVOICE_DESCRIPTION, LEG_PREIMAGE, startWeblnBoltz } from './boltz-mock-support.js'
import type { WeblnBoltz } from './boltz-mock-support.js'
import { paymentsEnv, hostOf, view as paymentsInProgress } from './payments-support.js'
import { newPaySite, rowsOf, settledSheet } from './pay-sheet-support.js'
import { buttonOf, named, openName, readMark, seedHttpRowOn } from './plain-http-name-support.js'
import { NAMED_HOST_RULES } from './use-support.js'
import type { AppServer } from './use-support.js'
import { WALLET_ACCOUNT_LABEL } from './wallet-package-support.js'
import { WEBLN_DOOR } from '../../src/packages/wallet/integration/doors.js'
import { armWebln, clickWebln, DENIED_WORDS, NO_CLICK_WORDS, UNREACHABLE_WORDS, weblnCall, weblnSettled, weblnShape } from './webln-support.js'

let rpc: RunningEthRpcFixture
let boltz: WeblnBoltz
let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  boltz = await startWeblnBoltz()
  const launched = await launchShell({ env: { ...paymentsEnv(rpc.url), ...boltz.env } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await boltz.close()
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page clicks to pay `invoice`; the first time, the person allows the site to ask for payments. The sheet is returned once it is drawn. */
async function askToPay (site: AppServer, view: Page, invoice: string, firstTime: boolean, shell: ElectronApplication = app): Promise<Page> {
  await armWebln(site, view, invoice)
  await clickWebln(view)
  if (firstTime) {
    const panel = await waitQuestion(shell)
    await panel.waitForSelector('.q:not(.arming)')
    await answerQuestion(shell, 'Allow on this site')
  }
  const sheet = await waitConfirm(shell)
  await settledSheet(sheet)
  return sheet
}

it('[app:webln-other-methods-not-supported] has window.webln before the page\'s scripts, answers enable with nothing and rejects every other method as not supported, asking nobody', async () => {
  const { site, view } = await newPaySite(app, chrome, servers, 'webln-shape')
  expect(await weblnShape(site, view)).toEqual({ present: true, writable: true, configurable: true, methods: ['enable', 'getInfo', 'keysend', 'lnurl', 'makeInvoice', 'sendPayment', 'signMessage', 'verifyMessage'] })
  expect(await weblnCall(site, view, 'enable')).toBe('resolved')
  for (const [method, args] of [['getInfo', []], ['keysend', [{ destination: '02'.repeat(33), amount: 1 }]], ['makeInvoice', [{ amount: 1000 }]], ['signMessage', ['hello']], ['verifyMessage', ['sig', 'hello']], ['lnurl', ['lnurl1dp68gurn8ghj7']]] as const) {
    expect(await weblnCall(site, view, method, ...args), method).toBe('not supported')
  }
  // Nothing was asked and nothing was drawn, however many times.
  expect(await questionGone(app)).toBe(true)
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
  // A call that no click started is refused before anything is asked: by the page's own check where it sees no activation, else by the browser's record of the input.
  expect([NO_CLICK_WORDS, DENIED_WORDS]).toContain(await weblnCall(site, view, 'sendPayment', invoiceOf()))
  expect(await questionGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:webln-send-payment-opens-the-sheet] asks for the right to ask once, shows the invoice\'s amount and the ways to pay it on the payment sheet, and resolves with the preimage once the person pays', async () => {
  const { site, view } = await newPaySite(app, chrome, servers, 'webln-pay')
  await armWebln(site, view, invoiceOf({ sats: 2100 }))
  await clickWebln(view)
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const question = await readQuestion(panel)
  expect(question.origin).toContain(hostOf(site.origin))
  expect(JSON.stringify(question)).toContain('payments')
  await answerQuestion(app, 'Allow on this site')

  const sheet = await waitConfirm(app)
  await settledSheet(sheet)
  const said = await readConfirm(sheet)
  expect(said.asker).toContain(hostOf(site.origin))
  expect(said.asks).toBe('asks you to pay 2,100 sats (Lightning)')
  expect(said.shellRows).toContain('Amount: 0.00002100 BTC, as Orivon Bitcoin (as it names itself) read it')
  // The invoice's own description is the page's word, and the browser does not repeat it; the only page row is the time the invoice lapses.
  expect(said.payloadRows).toEqual([expect.stringMatching(/^Pay by: \d{4}-\d\d-\d\dT/)])
  expect(await sheet.evaluate(() => document.body.innerText)).not.toContain(INVOICE_DESCRIPTION)
  const rows = await rowsOf(sheet)
  expect(rows.length).toBeGreaterThanOrEqual(1)
  expect(rows[0]?.selected).toBe(true)
  expect(rows[0]?.text).toContain(`${WALLET_ACCOUNT_LABEL} from wallet.orivon.eth `)

  await pressConfirm(sheet)
  // Pay signs nothing: the one signature is asked in a sheet of its own.
  const leg = await waitConfirm(app, true, 60_000)
  expect((await readConfirm(leg)).asker).toContain(hostOf(site.origin))
  await pressConfirm(leg)
  const ended = await weblnSettled(site, view)
  expect(ended).toEqual({ result: { preimage: LEG_PREIMAGE } })
  expect(await waitFor(async () => await confirmGone(app))).toBe(true)

  // The right to ask is asked once per site: the next payment goes straight to its sheet.
  const again = await askToPay(site, view, invoiceOf({ sats: 3000 }), false)
  expect((await readConfirm(again)).asks).toBe('asks you to pay 3,000 sats (Lightning)')
  await pressReject(again)
  expect(await weblnSettled(site, view)).toEqual({ error: DENIED_WORDS })
}, QA_TEST_TIMEOUT_MS)

it('[app:webln-send-payment-opens-the-sheet] answers every unpaid end the same way: Cancel, and a preimage that is not the invoice\'s, read as the words of a payment that did not complete', async () => {
  const { site, view } = await newPaySite(app, chrome, servers, 'webln-unpaid')
  const sheet = await askToPay(site, view, invoiceOf(), true)
  await pressReject(sheet)
  expect(await weblnSettled(site, view)).toEqual({ error: DENIED_WORDS })
  expect(await waitFor(async () => await confirmGone(app))).toBe(true)

  // The leg ends with the preimage of another invoice's hash: the payment was made, and the page is not told it was paid.
  const other = await askToPay(site, view, invoiceOf({ hash: new Uint8Array(32).fill(5) }), false)
  await pressConfirm(other)
  const leg = await waitConfirm(app, true, 60_000)
  await pressConfirm(leg)
  expect(await weblnSettled(site, view)).toEqual({ error: UNREACHABLE_WORDS })
}, QA_TEST_TIMEOUT_MS)

it('[app:webln-send-payment-opens-the-sheet] opens the sheet for an invoice that lapses before any way could finish, offers none and says why', async () => {
  const { site, view } = await newPaySite(app, chrome, servers, 'webln-lapsing')
  const sheet = await askToPay(site, view, invoiceOf({ expirySeconds: 50 }), true)
  expect(await rowsOf(sheet)).toEqual([])
  expect(await sheet.evaluate(() => document.body.innerText)).toContain('The invoice lapses before some ways to pay it could finish')
  await pressReject(sheet)
  expect(await weblnSettled(site, view)).toEqual({ error: DENIED_WORDS })
}, QA_TEST_TIMEOUT_MS)

it('[app:webln-send-payment-opens-the-sheet] refuses an invoice it cannot pay before any question or sheet, in one sentence that names what it may be, and a site turned away is answered denied with no sheet', async () => {
  const { site, view } = await newPaySite(app, chrome, servers, 'webln-refused')
  // The same sentence whichever it is: the site holds nothing of the coin and nobody was asked, so no words of the Crypto reach it, and the sentence is the door's own.
  const refusedWords = WEBLN_DOOR.quiet?.malformed?.message
  for (const why of [/expired/, /no amount/, /another network/, /not a valid BOLT 11 invoice/]) expect(refusedWords).toMatch(why)
  const cases: Array<[string, string]> = [
    ['expired', invoiceOf({ ageSeconds: 7200, expirySeconds: 3600 })],
    ['amountless', invoiceOf({ sats: null })],
    ['the main network on a build run on the Bitcoin regtest', invoiceOf({ network: 'lnbc' })],
    ['testnet', invoiceOf({ network: 'lntb' })],
    ['not an invoice', 'lnbcrt21u1notaninvoice']
  ]
  for (const [name, invoice] of cases) {
    await armWebln(site, view, invoice)
    await clickWebln(view)
    const seen = await weblnSettled(site, view)
    expect(seen.error, name).toBe(refusedWords)
    expect(await questionGone(app), name).toBe(true)
    expect(await confirmGone(app), name).toBe(true)
  }
  // Too long to be an invoice.
  expect(await weblnCall(site, view, 'sendPayment', `lnbcrt${'q'.repeat(5000)}`)).toBe(refusedWords)

  // A site the person turns away is answered like a payment they declined, and no sheet is drawn.
  await armWebln(site, view, invoiceOf())
  await clickWebln(view)
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Not now')
  expect(await weblnSettled(site, view)).toEqual({ error: DENIED_WORDS })
  expect(await confirmGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:webln-send-payment-opens-the-sheet] pays nothing in a private window: the person is told so, and the page is answered like a payment they declined', async () => {
  const launched = await launchShell({ args: ['--orivon-private'], env: { ...paymentsEnv(rpc.url), ...boltz.env } })
  try {
    await stubNativeDialogs(launched.app)
    const { site, view } = await newPaySite(launched.app, launched.chrome, servers, 'webln-private')
    await armWebln(site, view, invoiceOf())
    await clickWebln(view)
    // No Crypto answers the name in this window, so the wallet's notice stands in place of any question.
    const said = await readQuestion(await waitQuestion(launched.app))
    expect(said.message).toBe(PRIVATE_WINDOW_WORDS)
    expect(await confirmGone(launched.app)).toBe(true)
    await answerQuestion(launched.app, 'Close')
    expect(await weblnSettled(site, view)).toEqual({ error: DENIED_WORDS })
  } finally {
    await closeElectron(launched.app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-marks-an-unprotected-page] opens the sheet of a sendPayment from a page an unprotected mount served wearing the Unprotected mark, and one press pays nothing', async () => {
  const record = await startRecordServer({ files: { '/': named('plain record') } })
  const launched = await launchShell({
    args: [NAMED_HOST_RULES],
    seedProfile: seedHttpRowOn,
    env: { ...paymentsEnv(rpc.url), ...boltz.env, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'unprotected.eth': { 'content.http': record.url } }), ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1' }
  })
  try {
    await stubNativeDialogs(launched.app)
    const plain = await openName(launched.app, launched.chrome, 'unprotected.eth', 'plain record', record)
    expect((await readShield(launched.chrome)).mark).toBe('Unprotected')
    // The site's right to ask is asked as for any page, and the sheet follows it.
    const sheet = await askToPay(plain.site, plain.view, invoiceOf({ sats: 2100 }), true, launched.app)
    expect((await readConfirm(sheet)).asks).toBe('asks you to pay 2,100 sats (Lightning)')
    const shown = await readMark(sheet)
    expect(shown.marks, 'the address bar\'s word, in the facts strip').toEqual(['Unprotected:Unprotected'])
    expect(shown.line).toContain('came over plain HTTP from a server nothing could check')
    expect(shown.risk, 'the risk a red mark is shown at, which asks for two presses').toBe('High risk')
    expect(await buttonOf(sheet)).toBe('Pay with 1 (press twice)')
    await pressConfirmOnce(sheet)
    await sheet.waitForSelector('.cs-confirm.pressed')
    expect(await buttonOf(sheet), 'one press asks for the second and pays nothing').toBe('Press again to pay with 1')
    expect((await paymentsInProgress(launched.app)).items).toEqual([])
    await pressReject(sheet)
    expect(await weblnSettled(plain.site, plain.view)).toEqual({ error: DENIED_WORDS })
    expect(await confirmGone(launched.app)).toBe(true)
  } finally {
    await closeElectron(launched.app).catch(() => {})
    await record.close()
  }
}, QA_TEST_TIMEOUT_MS)
