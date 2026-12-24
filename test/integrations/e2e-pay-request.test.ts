// `orivon.pay` from a real page in the real shell: a request is taken only from a page whose script the person's own click started, the
// site's right to ask for payments is asked once through the question every standard code draws, and a payment that the person did not
// confirm ends one way, `denied`, whatever the reason. Where the sheet is drawn and what it shows is `e2e-pay-sheet.test.ts`'s. A page
// that is not secure (plain http to a name that is not this computer) is answered `unavailable` before any of that, and a request that names
// the Ethereum zero address as a payee is answered `invalid` with no question and no sheet. An https name whose files an unprotected mount
// served (a `.eth` name loaded through its `content.http` record) reaches the sheet, which wears the Unprotected mark. A payee that the Crypto of its
// coin refuses, and one that no Crypto could judge, open no sheet: the page reads `denied` for both, and the person is told which.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-request.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { REFUSED_PAYEE_WORDS, UNJUDGED_PAYEE_WORDS } from '../../src/main/payments/pay-request.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { confirmGone, pressConfirmOnce, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { readShield } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { ddocSite, startRecordServer } from '../web3/record-server-support.js'
import type { RecordServer } from '../web3/record-server-support.js'
import { armButton, click, DENIED_MESSAGE, forgeUserActivation, payOutcome, seen, settled, statusOf, waitNotice } from './pay-support.js'
import type { PaySeen } from './pay-support.js'
import { paymentsEnv, view as paymentsInProgress } from './payments-support.js'
import { buttonOf, named, openName as openNameIn, readMark, seedHttpRowOn } from './plain-http-name-support.js'
import { NAMED_HOST_RULES, readRows, registerBareSite, startAppServer, underName } from './use-support.js'
import type { AppServer } from './use-support.js'

/** How long a question that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 600

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const BITCOIN_PAYEE = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

/** A link to an address on the chain, with the amount it states. */
const BITCOIN_LINK = `bitcoin:${BITCOIN_PAYEE}?amount=0.001`

/**
 * The one script a hash tree can name for the page's calls: it runs what the spec last left on the window, since a tree cannot serve a script
 * written afterwards. Code compiled from a string has no script of its own, so a click handler it registers is run through a frame of this
 * file: that is how a page's own script holds a handler, and the only way `orivon.*` attributes a call made from one.
 */
const CHECKED_PAGE_SCRIPT = [
  'if (!window.__orivonHandlersRun) {',
  '  window.__orivonHandlersRun = true',
  '  const add = EventTarget.prototype.addEventListener',
  '  EventTarget.prototype.addEventListener = function (type, handler, options) { return add.call(this, type, typeof handler === "function" ? function (event) { return handler.call(this, event) } : handler, options) }',
  '}',
  '(0, eval)(window.__orivonNext)'
].join('\n')

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []
/** The web servers the two `.eth` names of the secure-page spec point at: plain HTTP (the HTTP row is on) and TLS. */
let plainRecord: RecordServer
let tlsRecord: RecordServer
/** The plain-HTTP server of a name that also gives a DDOC hash tree: its files are checked, though the transport is not. */
let checkedRecord: RecordServer
/** The same kind of server for a second name, with a page of its own: the title the spec waits on tells a name that has loaded from the tab it left. */
let linkedRecord: RecordServer
let tlsDir: string
/** The chain the Account's funds are read from, so a sheet has routes and its Pay button can be pressed. */
let rpc: RunningEthRpcFixture

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  tlsDir = mkdtempSync(join(tmpdir(), 'orivon-pay-tls-'))
  const tls = selfSigned(tlsDir, ['127.0.0.1'])
  plainRecord = await startRecordServer({ files: { '/': named('plain record') } })
  tlsRecord = await startRecordServer({ files: { '/': named('tls record') }, tls })
  const checked = await ddocSite({ '/index.html': named('checked record'), '/__as-page-script.js': CHECKED_PAGE_SCRIPT })
  checkedRecord = await startRecordServer({ files: { ...checked.files, '/': named('checked record') } })
  const linked = await ddocSite({ '/index.html': named('linked record'), '/__as-page-script.js': CHECKED_PAGE_SCRIPT })
  linkedRecord = await startRecordServer({ files: { ...linked.files, '/': named('linked record') } })
  const launched = await launchShell({
    args: [NAMED_HOST_RULES, `--ignore-certificate-errors-spki-list=${tls.spki}`],
    seedProfile: seedHttpRowOn,
    env: {
      ...paymentsEnv(rpc.url),
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'unprotected.eth': { 'content.http': plainRecord.url }, 'protected.eth': { 'content.https': tlsRecord.url }, 'checked.eth': { 'content.http': checkedRecord.url, 'content.ddoc': checked.bundleHash }, 'linked.eth': { 'content.http': linkedRecord.url, 'content.ddoc': linked.bundleHash } }),
      ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1'
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([...servers.map(async (server) => { await server.close() }), plainRecord.close(), tlsRecord.close(), checkedRecord.close(), linkedRecord.close(), rpc.close()])
  rmSync(tlsDir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const openName = async (name: string, title: string, record: RecordServer, checked = false): Promise<{ site: AppServer, view: Page }> => await openNameIn(app, chrome, name, title, record, checked)

/** A link to an address on the chain in the page the person is looking at, in a place a real click reaches. */
async function addBitcoinLink (view: Page): Promise<void> {
  await view.evaluate((href: string) => {
    const link = document.createElement('a')
    link.id = 'bitcoin'
    link.href = href
    link.textContent = 'Pay'
    link.style.cssText = 'position:fixed;left:20px;top:100px;width:200px;height:60px;display:block'
    document.body.appendChild(link)
  }, BITCOIN_LINK)
}

/** A fresh site: its own origin, so the answer about its right to ask never reaches another test. */
async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

it('[app:pay-needs-user-activation] answers denied, with no question and no sheet, to a call the person\'s own click did not start', async () => {
  const { site, view } = await newSite('pay-activation')
  // A call from a script that no click started.
  expect(await payOutcome(site, view)).toBe('denied')

  // A script's own click is not the person's: the browser's record of input holds none.
  await armButton(site, view)
  expect(await pageCall(site, view, () => { document.getElementById('pay')?.click() })).toBeUndefined()
  expect(await waitFor(async () => (await seen(site, view))[0]?.error !== undefined)).toBe(true)
  expect((await seen(site, view))[0]).toMatchObject({ error: 'denied' })

  // A page that makes its own `navigator.userActivation` read active: the page owns that object, the browser does not read it from there.
  await forgeUserActivation(site, view)
  expect(await payOutcome(site, view)).toBe('denied')

  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-asks-the-pay-grant-once] asks the site\'s right to ask for payments once, before any sheet, and a payment the person closes ends denied', async () => {
  const { site, view } = await newSite('pay-grant')
  await armButton(site, view, 2)
  await click(view)

  // The page has learned nothing while the person decides: not whether payments work, and not whether it may ask.
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  await delay(ABSENCE_SETTLE_MS)
  const rows = await readRows(panel)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ words: 'Ask you for payments', tag: 'PAY_0_1', on: true })
  expect(rows[0]?.detail).toContain('What it learns: nothing: the browser answers')
  expect((await readQuestion(panel)).origin).toContain(new URL(site.origin).host)
  expect((await seen(site, view)).map((record) => record.id)).toEqual([undefined, undefined])

  // A second payment while the tab has one open is refused as too many at once; it did not draw a second question.
  expect(await waitFor(async () => (await seen(site, view))[1]?.error === 'limit')).toBe(true)
  expect((await seen(site, view))[0]).toMatchObject({ closed: false })
  await answerQuestion(app, 'Allow on this site')

  // The sheet is drawn on the tab that asked, with what it is asked for; nothing here can pay it, and the sheet says so.
  const sheet = await waitConfirm(app)
  const said = await readConfirm(sheet)
  expect(said.asks).toBe('asks you to pay 25.00 USD')
  expect(said.asker).toContain(new URL(site.origin).host)
  expect(await waitFor(async () => (await seen(site, view))[0]?.id !== undefined)).toBe(true)
  const during = (await seen(site, view))[0] as PaySeen
  expect(during.id).toMatch(/^pay_[0-9a-f]{32}$/)
  expect(during.frozen).toBe(true)
  expect(during.ended).toBeUndefined()
  expect(await statusOf(site, view)).toBe('asking')

  await pressReject(sheet)
  const ended = await settled(site, view, 0)
  expect(ended.ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
  expect(await waitFor(async () => (await seen(site, view))[0]?.closed === true)).toBe(true)
  expect(await statusOf(site, view)).toBe('denied')
  expect(await questionGone(app)).toBe(true)

  // The right is held now: the next click goes straight to the sheet, and ends the same way.
  await armButton(site, view)
  await click(view)
  await pressReject(await waitConfirm(app))
  expect((await settled(site, view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
  expect(await questionGone(app)).toBe(true)
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-asks-the-pay-grant-once] answers a site the person turned away denied, and shows no sheet', async () => {
  const { site, view } = await newSite('pay-declined')
  await armButton(site, view)
  await click(view)
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await settled(site, view, 0)).toMatchObject({ error: 'denied' })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-refuses-the-zero-address] answers invalid, with no question and no sheet, to a request that names the zero address as an Ethereum payee, for the coin and for a token, alone or among other ways to be paid', async () => {
  const { site, view } = await newSite('pay-zero-address')
  const words = 'orivon.pay: the zero address as a payee, where funds could not be taken back'
  for (const accepts of [
    [{ code: 'ETH_0_1', to: ZERO_ADDRESS }],
    [{ code: 'ETH_0_1', asset: 'USDC', to: ZERO_ADDRESS }],
    [{ code: 'BTC_0_1', to: BITCOIN_PAYEE }, { code: 'ETH_0_1', asset: 'USDC', to: ZERO_ADDRESS, chain: 'sepolia' }]
  ]) {
    await armButton(site, view, 1, { amount: { value: '25.00', unit: 'USD' }, accepts })
    await click(view)
    expect(await settled(site, view, 0)).toMatchObject({ error: 'invalid', message: words })
    await delay(ABSENCE_SETTLE_MS)
    expect(await questionGone(app)).toBe(true)
    expect(await confirmGone(app)).toBe(true)
    expect((await paymentsInProgress(app)).items).toEqual([])
  }
  expect(await noNativeDialogs(app)).toEqual([])

  // A payee that is a real address is asked about as ever: the refusal is of the zero address alone.
  await armButton(site, view)
  await click(view)
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await settled(site, view, 0)).toMatchObject({ error: 'denied' })
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-needs-a-secure-page] answers unavailable, with no question and no sheet, to a call the person\'s click started on a plain-http page that is not on this computer', async () => {
  const served = await startAppServer()
  servers.push(served)
  const site = underName(served)
  expect(new URL(site.origin).protocol).toBe('http:')
  await registerBareSite(app, site.origin, 'pay-plain-http')
  const view = await visit(app, chrome, `${site.origin}/`)
  await armButton(site, view)
  await click(view)
  expect(await settled(site, view, 0)).toMatchObject({ error: 'unavailable' })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])

  // The same server under the name of this computer is a secure page, and the same click asks the person.
  const here = served
  await registerBareSite(app, here.origin, 'pay-loopback')
  const local = await visit(app, chrome, `${here.origin}/`)
  await armButton(here, local)
  await click(local)
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await settled(here, local, 0)).toMatchObject({ error: 'denied' })
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-marks-an-unprotected-page] asks the person, then opens the sheet wearing the Unprotected mark for an https name whose files an unprotected mount served, and marks no sheet of a name reached over https', async () => {
  const plain = await openName('unprotected.eth', 'plain record', plainRecord)
  expect(plainRecord.requests.some((request) => request.method === 'GET' && request.path === '/')).toBe(true)
  expect((await readShield(chrome)).mark).toBe('Unprotected')
  // The pointer is off the mark, whose hover tint is a darker red.
  await chrome.mouse.move(5, 5)
  const barColour = await chrome.evaluate(() => getComputedStyle(document.querySelector('#web3-mark') as HTMLElement).backgroundColor)
  await armButton(plain.site, plain.view)
  await click(plain.view)
  // The site's right to ask is asked as for any page, and the sheet follows it.
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  const marked = await waitConfirm(app)
  const shown = await readMark(marked)
  expect(shown.marks, 'the address bar\'s word, in the facts strip').toEqual(['Unprotected:Unprotected'])
  expect(shown.colour, 'in the address bar\'s colour').toBe(barColour)
  expect(shown.line).toContain('came over plain HTTP from a server nothing could check')
  expect(shown.risk, 'the risk a red mark is shown at, which asks for two presses').toBe('High risk')
  expect(await buttonOf(marked)).toBe('Pay with 1 (press twice)')
  await pressConfirmOnce(marked)
  await marked.waitForSelector('.cs-confirm.pressed')
  expect(await buttonOf(marked), 'one press asks for the second and pays nothing').toBe('Press again to pay with 1')
  expect((await paymentsInProgress(app)).items).toEqual([])
  await pressReject(marked)
  expect((await settled(plain.site, plain.view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
  expect(await confirmGone(app)).toBe(true)

  // A bitcoin: link the person follows on the same page is a payment that page starts, and its sheet wears the same mark: the link needs no right to ask, and the build opens bitcoin: links in the wallet package's links row, so no question comes first, not even which app opens it.
  await addBitcoinLink(plain.view)
  await plain.view.click('#bitcoin')
  const linkSheet = await waitConfirm(app)
  expect((await readConfirm(linkSheet)).asks).toBe('asks you to pay 0.001 BTC')
  const linkShown = await readMark(linkSheet)
  expect(linkShown.marks, 'the address bar\'s word, in the facts strip').toEqual(['Unprotected:Unprotected'])
  expect(linkShown.line).toContain('came over plain HTTP from a server nothing could check')
  expect(linkShown.risk).toBe('High risk')
  expect(await questionGone(app)).toBe(true)
  // This fixture's Account holds no bitcoin, so the link's sheet has no route and its button reads plain Pay with nothing to press: the two presses are proven on the sheets above and in e2e-webln.
  expect(await buttonOf(linkSheet)).toBe('Pay')
  expect((await paymentsInProgress(app)).items).toEqual([])
  await pressReject(linkSheet)
  expect(await confirmGone(app)).toBe(true)

  // The same kind of name loaded from a server over https is unchecked too, and the network cannot alter it: its sheet wears no mark.
  const secure = await openName('protected.eth', 'tls record', tlsRecord)
  expect((await readShield(chrome)).mark).toBe('Web2')
  await armButton(secure.site, secure.view)
  await click(secure.view)
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  const unmarked = await waitConfirm(app)
  expect(await readMark(unmarked)).toMatchObject({ marks: [], line: '', risk: 'Medium risk' })
  expect(await buttonOf(unmarked), 'one press pays, as for any page').toBe('Pay with 1')
  await pressReject(unmarked)
  expect((await settled(secure.site, secure.view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-needs-a-secure-page] asks as usual when the same plain-HTTP transport carried a hash tree the name gave, since the files were checked', async () => {
  const checked = await openName('checked.eth', 'checked record', checkedRecord, true)
  expect(checkedRecord.requests.some((request) => request.method === 'GET' && request.path === '/')).toBe(true)
  expect((await readShield(chrome)).mark).not.toBe('Unprotected')
  await armButton(checked.site, checked.view)
  await click(checked.view)
  // A call the gate refused is told apart from a question that is slow to come: the page's own record of the call shows it.
  await waitFor(async () => (await seen(checked.site, checked.view))[0]?.error !== undefined || (await questionGone(app)) === false)
  const answered = (await seen(checked.site, checked.view))[0]
  expect(answered?.error, `how the page was answered: ${answered?.message ?? ''}`).toBeUndefined()
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  const sheet = await waitConfirm(app)
  expect((await readMark(sheet)).marks, 'the files were checked, so the sheet is not marked').toEqual([])
  await pressReject(sheet)
  expect((await settled(checked.site, checked.view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-needs-a-secure-page] opens the payment sheet for a bitcoin: link a checked .eth page holds, and asks as usual for a payment the page then asks for', async () => {
  const linked = await openName('linked.eth', 'linked record', linkedRecord, true)
  expect((await readShield(chrome)).mark).not.toBe('Unprotected')
  // The link starts a navigation that commits nothing: the tab goes on showing the document that was checked, so neither the link nor a call after it is turned away.
  await addBitcoinLink(linked.view)
  await linked.view.click('#bitcoin')
  const sheet = await waitConfirm(app)
  const said = await readConfirm(sheet)
  expect(said.asks).toBe('asks you to pay 0.001 BTC')
  expect(said.asker).toContain('linked.eth')
  await pressReject(sheet)
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])

  await armButton(linked.site, linked.view)
  await click(linked.view)
  await waitFor(async () => (await seen(linked.site, linked.view))[0]?.error !== undefined || (await questionGone(app)) === false)
  const answered = (await seen(linked.site, linked.view))[0]
  expect(answered?.error, `how the page was answered: ${answered?.message ?? ''}`).toBeUndefined()
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  await pressReject(await waitConfirm(app))
  expect((await settled(linked.site, linked.view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
}, QA_TEST_TIMEOUT_MS)

/** A test-network address, which is not one of the coin a request for Bitcoin is paid in. */
const TEST_NETWORK_PAYEE = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'

/** Switches the installed Bitcoin Crypto off or on, as the person's own switch does. */
async function switchBitcoin (on: boolean): Promise<void> {
  const switched = await app.evaluate((_electron, turnOn: boolean) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { entries: () => ReadonlyArray<{ id: string, key: string, type: string }>, switchOn: (id: string, key: string) => boolean, switchOff: (id: string, key: string) => boolean } }).__orivonDevIntegrations
    const rows = (hook?.entries() ?? []).filter((row) => row.type === 'crypto' && row.key.includes('BTC_0_1'))
    return rows.map((row) => turnOn ? hook?.switchOn(row.id, row.key) : hook?.switchOff(row.id, row.key))
  }, on)
  expect(switched).toEqual([true])
}

it('[app:pay-says-why-a-payee-was-not-paid] answers denied, with no sheet, for an address the Crypto of its coin refuses and for one nobody could judge, and tells the person which', async () => {
  const { site, view } = await newSite('pay-payee')
  const askAt = async (to: string): Promise<void> => {
    await armButton(site, view, 1, { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to }] })
    await click(view)
  }
  /** Reads the notice in the sheet's place, closes it, and reads what the page was answered. */
  const told = async (words: string): Promise<void> => {
    const { said } = await waitNotice(app)
    expect(said.message).toBe(words)
    expect(said.buttons).toEqual(['Close'])
    expect(await confirmGone(app)).toBe(true)
    await answerQuestion(app, 'Close')
    expect((await settled(site, view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
    expect((await paymentsInProgress(app)).items).toEqual([])
  }

  await askAt(TEST_NETWORK_PAYEE)
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  await told(REFUSED_PAYEE_WORDS)

  await switchBitcoin(false)
  try {
    await askAt(BITCOIN_PAYEE)
    await told(UNJUDGED_PAYEE_WORDS)
  } finally {
    await switchBitcoin(true)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
