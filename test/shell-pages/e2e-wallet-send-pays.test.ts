// A send made in the wallet page, through the real shell to the network: the form, the payment sheet, the signature sheet, the key and the raw transaction the Ethereum fixture chain receives. The
// test build's fake executor signs a fixed payee whatever the leg pays, so these sends run the real direct transfer over the chain fixture, and what they prove is read on the chain's side: the
// fixture's record of every raw transaction it took says what was sent and, for a send that must not happen, that nothing was.
// The Account is the fixture Account of test/apps/integrations/test-account/ (it holds no key: the spec plays its device, signing what it is asked), and the Ethereum Crypto is the wallet package's, which counts
// what the Account holds and words the transaction; the name resolver is the fixture of test/apps/integrations/fixturens-resolver.
//   - A name that answers the same after the last Confirm: both sheets name the name, who answered and the account, the chain receives one transaction to the account, and the resolver was asked
//     the same question twice, the form's and the recheck's, with the same keys of context.
//   - A name whose answer changed after Pay and before Confirm: the sheet says so, the chain receives nothing, the Account is asked for no signature, the signing log has no signed line for it, the form says so, a new lookup pays the new
//     account, and the report counts it and notes it in fixed words that name neither the name nor an account.
//   - A name whose resolver does not answer the recheck: the sheet and the form say it could not be asked again, the Account is asked for no signature, and the chain receives nothing.
//   - A typed address: both sheets say the person typed it and name the account, neither says who answered or what proves it, the installed Crypto's reading is drawn under its name, the Account signs
//     once, and the chain receives one transaction to the address for the form's amount.
// A send that reaches the chain ends "Sending", never "Sent": the fixture chain's receipts are not proven (only the light client proves one), so a mainnet payment stays under way, and the payments hold
// an address's nonce until a proven block. Each case therefore starts a shell of its own. The form's words for a paid send are proven by the unit test of its words. A name paid in Bitcoin is
// not run to its end: this suite has no Bitcoin chain fixture, so the unit tests of the send book and of the recheck cover it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-wallet-send-pays.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, readConfirm } from '../support/confirm-support.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { CHECKSUMMED, LOWER, SHOP, openSendView, startSendRig, textOf } from '../support/wallet-send-support.js'
import type { SendRig } from '../support/wallet-send-support.js'
import { askedOne, deviceSignsOne } from '../integrations/third-party-account-series-support.js'
import { WAIT_PRINCIPAL } from '../integrations/third-party-account-support.js'
import { ADDRESS_FOUR, ADDRESS_ONE, ADDRESS_TWO, CHANGED_TABLE, MAINNET_COIN, PAY_TABLE, paidBy, resolverSeam, signingLog, startMiningFixture, toSignature } from '../support/wallet-send-pays-support.js'
import type { AskedContext, AskedPayment } from '../support/wallet-send-pays-support.js'

const TYPED_ROW = 'Paid to: An address you typed'
const NOT_PROVEN_WORDS = 'Proof: Not proven: the answer is the word of whoever answered'
const NOT_PROVEN_CHIP = 'Name answer not proven'
const ANSWERED_BY_RESOLVER = 'Answered by: Fixture names'
const CHANGED_ON_SHEET = 'The account a name is paid to changed after the person looked it up, so the send was stopped and nothing was sent.'
const UNREAD_ON_SHEET = 'A name could not be looked up again right before a send was signed, so the send was stopped and nothing was sent.'
const CENT = 10n ** 16n
const SEND_TIMEOUT_MS = QA_TEST_TIMEOUT_MS * 4
/** Whose words the headline and the rows of the transaction are, as the signature sheet says it. */
const READ_BY_CRYPTO = 'Read by Orivon Ethereum (as it names itself), Not rated'

let mainnet: RunningEthRpcFixture
let sending: SendRig
let app: ElectronApplication
let chrome: Page
let wallet: Page

beforeAll(async () => {
  mainnet = await startMiningFixture()
  sending = await startSendRig(mainnet.url, PAY_TABLE, { fixtures: true, walletCryptos: true })
}, 120_000)

afterAll(async () => {
  await sending?.close()
  await mainnet?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A shell on a profile that holds the installed resolver, at an empty Send form; it is closed, with its profile, when `run` ends. */
async function inShell (run: () => Promise<void>): Promise<void> {
  app = await sending.launch(await sending.install())
  try {
    chrome = findChrome(app)
    wallet = await openSendView(app, chrome, '/send', sending.lines)
    await run()
  } finally {
    await closeElectronApp(app, APP_CLOSE_RACE_MS)
  }
}

/**
 * Waits for what follows a Confirm that must not use the key: the sheet says why, or (the bug this guards) a transaction reaches the chain. The chain is read first, since it is what money moves on;
 * then the sheet's words are read and the sheet is closed with its own button. Returns what the sheet said.
 */
async function refusedOnSheet (signing: Page, start: number): Promise<string> {
  const said = async (): Promise<boolean> => await signing.locator('.cs-failure').count().then((count) => count > 0, () => false)
  expect(await waitFor(async () => mainnet.sends.length > start || await said(), 60_000)).toBe(true)
  expect(mainnet.sends.length - start, 'raw transactions that reached the chain').toBe(0)
  const words = await textOf(signing, '.cs-failure')
  // A refusal of the browser is said alone: the Account did not fail, so the sheet never begins with the Account's words.
  expect(words).not.toContain('Your account could not sign:')
  await signing.locator('.cs-close').click()
  expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
  return words
}

/** How many signatures the fixture Account has been asked for, one at a time. */
const askedCount = async (): Promise<number> => (await askedOne(app, WAIT_PRINCIPAL)).length
/** Presses Confirm and plays the Account's device: it signs the one request the key is used for, as the device would. */
async function confirmAndSign (signing: Page): Promise<void> {
  const before = await askedCount()
  await pressConfirm(signing)
  await deviceSignsOne(app, WAIT_PRINCIPAL, before)
}

const signedLines = async (): Promise<number> => (await signingLog(app)).filter((line) => line.outcome === 'signed').length
const askedOf = async (name: string): Promise<AskedPayment[]> => (await resolverSeam<AskedPayment[]>(app, 'askedPayments')).filter((asked) => asked.name === name)
const contextsOf = async (name: string): Promise<AskedContext[]> => (await resolverSeam<AskedContext[]>(app, 'askedContexts')).filter((asked) => asked.name === name)
const statusIs = async (words: string): Promise<boolean> => await waitFor(async () => (await textOf(wallet, '.send-status')) === words, 30_000)

/** Nothing reached the chain: an absence, so it is read once after a signal that the send ended and a settle. */
async function sentNothing (chain: RunningEthRpcFixture, before: number): Promise<void> {
  await delay(ABSENCE_SETTLE_MS)
  expect(chain.sends).toHaveLength(before)
}

/** The report as a person would send it: the counts of the sends, the notes of problems, and the text, which must hold nothing that names a send's recipient. */
async function reportOf (): Promise<{ text: string, sends: Record<string, number>, problems: Array<{ area: string, summary: string, code?: string, count: number }> }> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await report.waitForSelector('#report-what')
  await report.fill('#report-what', 'A problem with a send')
  expect(await waitFor(async () => (await report.locator('#report-preview').textContent() ?? '').includes('A problem with a send'))).toBe(true)
  const text = await report.locator('#report-preview').textContent() ?? ''
  const shown = JSON.parse(text) as { diagnostics: { browser: { walletSends: Record<string, number> }, problems: Array<{ area: string, summary: string, code?: string, count: number }> } }
  return { text, sends: shown.diagnostics.browser.walletSends, problems: shown.diagnostics.problems }
}

/**
 * No line of the report or of the log names a name or an account of a send. The resolver's namespace alone is named by the report's name router (a top-level
 * domain on the integration path, the built-in Chromium row of its group), by its host's own lines, which no send wrote, and by the host's line for a call to the
 * resolver that failed (`[integration-host] integration:https://<host>#<id> <call> failed (<code>)`), which names the integration and the call and carries only the browser's
 * own words, never the integration's: that line may not hold the namespace after its principal.
 */
function expectNoneNamed (text: string, secrets: readonly string[]): void {
  const hits = (secret: string): string[] => `${text}\n${mainOutput(app)}`.split('\n').filter((line) => line.toLowerCase().includes(secret.toLowerCase())).map((line) => line.trim().slice(0, 160))
  for (const secret of secrets) expect(hits(secret), secret).toEqual([])
  /** The host's line for a failed call to an integration: it names the integration's principal, then the call and the code, and the namespace appears nowhere after the principal. */
  const failedCallLine = (line: string): boolean => {
    const form = /\[integration-host\] integration:https:\/\/\S+#\S+ \S+ failed \(/.exec(line)
    return form !== null && !line.slice(form.index + form[0].length).toLowerCase().includes('fixturens')
  }
  expect(hits('fixturens').filter((line) => !/^"fixturens",?$|builtin:chromium-fixturens|integration-host fixturens/.test(line) && !failedCallLine(line)), 'fixturens').toEqual([])
}

it('sends to a name that answers the same after the last Confirm: both sheets name the name, who answered and the account, the chain receives one transaction to it, and the resolver was asked twice alike', async () => {
  const start = mainnet.sends.length
  await inShell(async () => {
    const { payment, signing } = await toSignature(app, wallet, 'shop.fixturens')
    expect(payment.shellRows).toEqual(['Amount: 0.01 ETH', 'Paid to: shop.fixturens', `Account: ${SHOP}`, ANSWERED_BY_RESOLVER, NOT_PROVEN_WORDS])
    expect(payment.chips).toEqual([NOT_PROVEN_CHIP])

    const said = await readConfirm(signing)
    expect(said.asker).toContain('Your wallet')
    // The headline is the installed Crypto's own words, and the sheet says they are its.
    expect(said.headline).toBe('Send 0.01 ETH to 0x5aAe...eAed')
    expect(said.readBy).toBe(READ_BY_CRYPTO)
    // What the person confirms is what the key signs: the rows the installed Crypto read out of the transaction name the account the name answered and the form's amount.
    expect(said.payloadRows).toEqual(expect.arrayContaining([`To: ${SHOP}`, 'Amount: 0.01 ETH']))
    expect(said.shellRows).toEqual(expect.arrayContaining(['Paid to: shop.fixturens', `Account: ${SHOP}`, ANSWERED_BY_RESOLVER, NOT_PROVEN_WORDS]))
    expect(said.chips).toContain(NOT_PROVEN_CHIP)
    expect(mainnet.sends).toHaveLength(start)

    await confirmAndSign(signing)
    expect(await waitFor(() => mainnet.sends.length === start + 1, 30_000)).toBe(true)
    expect(paidBy(mainnet.sends[start] as string)).toMatchObject({ to: SHOP.toLowerCase(), value: CENT, chainId: 1 })

    // The resolver was asked when the form looked the name up and again right before the key was used: the same question, with the same keys of context.
    expect(await waitFor(async () => (await askedOf('shop.fixturens')).length === 2, 15_000)).toBe(true)
    expect(await askedOf('shop.fixturens')).toEqual([{ name: 'shop.fixturens', coinType: MAINNET_COIN }, { name: 'shop.fixturens', coinType: MAINNET_COIN }])
    const contexts = await contextsOf('shop.fixturens')
    expect(contexts).toHaveLength(2)
    expect(contexts[1]).toEqual(contexts[0])

    const { sends, text } = await reportOf()
    expect(sends).toMatchObject({ lookupAnswered: 1, lookupProven: 0, recheckSame: 1, recheckChanged: 0, recheckUnread: 0 })
    expectNoneNamed(text, ['shop.fixturens', SHOP])
  })
}, SEND_TIMEOUT_MS)

it('sends nothing to a name whose answer changed after Pay and before Confirm: the sheet and the form say so, the key signs nothing, the report counts it, and a new lookup pays the new account', async () => {
  const start = mainnet.sends.length
  await inShell(async () => {
    const { signing } = await toSignature(app, wallet, 'swap.fixturens')
    const signed = await signedLines()
    const asked = await askedCount()
    // After Pay and before Confirm the name is paid to another account.
    await resolverSeam(app, 'setFixtureAccounts', CHANGED_TABLE)

    await pressConfirm(signing)
    expect(await refusedOnSheet(signing, start)).toBe(CHANGED_ON_SHEET)
    expect(await askedCount(), 'the Account was asked for no signature').toBe(asked)
    expect(await statusIs('The account swap.fixturens is paid to changed after you looked it up. Nothing was sent. Look the name up again before you send.')).toBe(true)
    await sentNothing(mainnet, start)
    expect(await signedLines()).toBe(signed)
    expect((await signingLog(app)).at(-1)).toMatchObject({ outcome: 'failed' })

    // Looking the name up again pays what it answers now, and never the account the person saw first.
    await wallet.goto('orivon://wallet/send')
    await wallet.waitForSelector('#send-to')
    const again = await toSignature(app, wallet, 'swap.fixturens')
    const reread = await readConfirm(again.signing)
    expect(reread.shellRows).toContain(`Account: ${ADDRESS_TWO}`)
    // The transaction the Crypto read is to the new answer, never to the account the person saw first.
    expect(reread.payloadRows).toEqual(expect.arrayContaining([`To: ${ADDRESS_TWO}`, 'Amount: 0.01 ETH']))
    expect(reread.payloadRows).not.toContain(`To: ${ADDRESS_ONE}`)
    await confirmAndSign(again.signing)
    expect(await waitFor(() => mainnet.sends.length === start + 1, 30_000)).toBe(true)
    expect(paidBy(mainnet.sends[start] as string)).toMatchObject({ to: ADDRESS_TWO.toLowerCase(), value: CENT })

    // The report counts the lookups and rechecks, notes the change in fixed words, and holds neither the name nor either account.
    const report = await reportOf()
    expect(report.sends).toMatchObject({ lookupAnswered: 2, recheckSame: 1, recheckChanged: 1, recheckUnread: 0 })
    expect(report.problems.filter((problem) => problem.code === 'send-name-changed')).toMatchObject([{ area: 'wallet', summary: CHANGED_ON_SHEET, code: 'send-name-changed', count: 1 }])
    expectNoneNamed(report.text, ['swap.fixturens', ADDRESS_ONE, ADDRESS_TWO])
  })
  expect(mainnet.sends.map((raw) => paidBy(raw).to)).not.toContain(ADDRESS_ONE.toLowerCase())
}, SEND_TIMEOUT_MS)

it('sends nothing to a name whose resolver does not answer the recheck: the sheet and the form say it could not be asked again, and the report counts it', async () => {
  const start = mainnet.sends.length
  await inShell(async () => {
    const { signing } = await toSignature(app, wallet, 'slow-shop.fixturens')
    const signed = await signedLines()
    const asked = await askedCount()
    // The form's own lookup was let through; from here the resolver holds every call of a slow name, the recheck's among them.
    await resolverSeam(app, 'holdSlow')
    try {
      await pressConfirm(signing)
      expect(await waitFor(async () => (await askedOf('slow-shop.fixturens')).length === 2, 30_000)).toBe(true)
      // The router's own deadline ends the call that waits.
      expect(await refusedOnSheet(signing, start)).toBe(UNREAD_ON_SHEET)
    } finally {
      await resolverSeam(app, 'releaseSlow')
    }
    expect(await askedCount(), 'the Account was asked for no signature').toBe(asked)
    expect(await statusIs('Orivon could not ask about slow-shop.fixturens again, so nothing was sent. Try again when its name resolver answers.')).toBe(true)
    await sentNothing(mainnet, start)
    expect(await signedLines()).toBe(signed)

    const report = await reportOf()
    expect(report.sends).toMatchObject({ lookupAnswered: 1, recheckSame: 0, recheckChanged: 0, recheckUnread: 1 })
    expect(report.problems.filter((problem) => problem.code === 'send-name-unread')).toMatchObject([{ area: 'wallet', summary: UNREAD_ON_SHEET, code: 'send-name-unread', count: 1 }])
    expectNoneNamed(report.text, ['slow-shop.fixturens', ADDRESS_FOUR])
  })
}, SEND_TIMEOUT_MS * 2)

it('sends to a typed address: both sheets say the address was typed and name the account, no row says who answered or proves it, and the chain receives one transaction to it for the form\'s amount', async () => {
  const start = mainnet.sends.length
  await inShell(async () => {
    const { payment, signing } = await toSignature(app, wallet, CHECKSUMMED)
    expect(payment.asker).toContain('Your wallet')
    expect(payment.asks).toBe('asks you to send 0.01 ETH')
    // An address has no name and nobody answered it: the sheets say the amount, that the person typed the address, and the account in full.
    expect(payment.shellRows).toEqual(['Amount: 0.01 ETH', TYPED_ROW, `Account: ${CHECKSUMMED}`])
    expect(payment.chips).toEqual([])

    const said = await readConfirm(signing)
    expect(said.asker).toContain('Your wallet')
    expect(said.headline).toBe('Send 0.01 ETH to 0xd8dA...6045')
    expect(said.readBy).toBe(READ_BY_CRYPTO)
    expect(said.shellRows).toContain(TYPED_ROW)
    expect(said.shellRows).toContain(`Account: ${CHECKSUMMED}`)
    // The installed Crypto reads the transaction: its rows are drawn under its name, never as the browser's.
    expect(said.payloadRows).toEqual(expect.arrayContaining([`To: ${CHECKSUMMED}`, 'Amount: 0.01 ETH']))
    expect(said.shellRows.some((row) => row.startsWith('Answered by') || row.startsWith('Proof'))).toBe(false)
    expect(mainnet.sends).toHaveLength(start)

    const signed = await signedLines()
    await confirmAndSign(signing)
    expect(await waitFor(() => mainnet.sends.length === start + 1, 30_000)).toBe(true)
    expect(paidBy(mainnet.sends[start] as string)).toMatchObject({ to: LOWER, value: CENT, chainId: 1 })
    expect(await signedLines()).toBe(signed + 1)
    expect(await waitFor(async () => (await textOf(wallet, '.send-status')).startsWith('Sending.'), 15_000)).toBe(true)
  })
}, SEND_TIMEOUT_MS)
