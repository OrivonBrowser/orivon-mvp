// The wallet page's Send view, orivon://wallet/send: the recipient is an address or a name of any installed name system, and nothing reaches a payment sheet until the person has seen the
// account in full, who answered and whether it is proven. A name of Orivon's own ENS and a name of an installed name resolver are shown with the account in full, the answerer and their own
// not-proven words; a name with no account, a name nothing serves, a wrong checksum, the zero address, the contract of the token being sent and an address of the other coin are each refused in
// words with Continue off; editing the text or the asset clears an answer; an address in the query never fills the form. Continue opens the payment sheet on the wallet's own tab, asked by
// Your wallet with the same account, and Cancel ends it with nothing signed. A private window draws one notice and main answers no send request. The report counts the lookups by how they
// ended and holds neither a name nor an account. The Account that pays is the fixture Account of test/apps/integrations/test-account/ and the Ethereum Crypto the fixture Crypto of a site
// (test/apps/integrations/eth-crypto-fixture/), so the form names the one account that can pay Ethereum and says that no account can pay Bitcoin; a second run gives the Account Bitcoin keys and the Bitcoin Crypto of a fixture site
// (test/apps/integrations/btc-crypto-fixture/), so the form names the account that pays a Bitcoin send; the private window cases run on the wallet package's Account.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-wallet-send.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { SEND_ENDINGS } from '../../src/main/diagnostics/send-lookup-hook.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { BITCOIN, CHECKSUMMED, LOWER, SHOP, USDC_CONTRACT, WRONG_CHECKSUM, ZERO, ask, cardOf, continueOff, lookUp, openSendView, openWallet, startSendRig, textOf } from '../support/wallet-send-support.js'
import { FIXTURE_BTC_ADDRESS } from '../integrations/btc-crypto-support.js'
import { FIXTURE_ACCOUNT_LINE, FIXTURE_ADDRESS } from '../integrations/fixture-wallet-support.js'
import { launchPrivateWithWallet } from '../support/wallet-types-support.js'
import { settledSheet } from '../integrations/pay-sheet-support.js'

const TEST_PHRASE = 'test test test test test test test test test test test junk'
const HARDHAT_0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const PRIVATE_WORDS = 'Sending is not available in a private window. Open the wallet in a normal window to send.'
const NOT_PROVEN_FIXTURE = 'Not proven. fixture answered, and Orivon cannot check its answer.'
const NOT_PROVEN_RESOLVER = 'Not proven. Fixture names answered, and Orivon cannot check its answer.'
const CAUTION = 'This name has characters outside a to z, 0 to 9 and the hyphen. Some look like others: check every letter.'

let rpc: RunningEthRpcFixture

beforeAll(async () => { rpc = await startEthRpcFixture() }, 60_000)

afterAll(async () => {
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function reportOf (app: ElectronApplication, chrome: Page): Promise<{ text: string, sends: Record<string, number> }> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await report.waitForSelector('#report-what')
  await report.fill('#report-what', 'A problem with a send')
  expect(await waitFor(async () => (await report.locator('#report-preview').textContent() ?? '').includes('A problem with a send'))).toBe(true)
  const text = await report.locator('#report-preview').textContent() ?? ''
  const shown = JSON.parse(text) as { diagnostics: { browser: { walletSends: Record<string, number> } } }
  return { text, sends: shown.diagnostics.browser.walletSends }
}

it('looks a name or an address up in the Send view and shows the account in full, who answered and whether it is proven before any sheet, refuses what has no account, and Continue opens the payment sheet with the same account', async () => {
  const sending = await startSendRig(rpc.url, {}, { fixtures: true })
  let app: ElectronApplication | undefined
  try {
    // The run that installs the resolver, then the next start on the same profile: the resolver answers `.fixturens`, and Orivon's ENS answers `.eth` from the test build's names.
    const profile = await sending.install()
    app = await sending.launch(profile)
    const chrome = findChrome(app)

    // An address in the query opens an empty form, at the address with no query.
    const wallet = await openSendView(app, chrome, '/send?to=pay.eth', sending.lines)
    expect(await wallet.inputValue('#send-to')).toBe('')
    expect(await wallet.locator('.send-card').count()).toBe(0)
    expect(await continueOff(wallet)).toBe(true)
    expect(wallet.url()).toBe('orivon://wallet/send')
    expect(await textOf(wallet, '.view h2')).toBe('Send')
    expect(await wallet.locator('.side-item').allTextContents()).toEqual(['Accounts', 'Send', 'Addresses', 'Connections', 'Activity'])
    expect(await wallet.locator('.side-item[aria-current="page"]').allTextContents()).toEqual(['Send'])
    expect(await wallet.getAttribute('#send-to', 'placeholder')).toBe('Address or name, such as alice.eth')
    expect(await textOf(wallet, '.send-recheck')).toBe('Orivon looks the name up again right before you sign, and stops the send if the answer changed.')

    // The account it pays from is shown, and so is the unit after the amount.
    const context = await ask(wallet, { type: 'send.context' })
    const from = context['from'] as Record<string, { label: string, address: string }>
    expect(from['ETH_0_1']).toEqual({ label: FIXTURE_ACCOUNT_LINE, address: FIXTURE_ADDRESS })
    expect(await textOf(wallet, '.send-from')).toContain(from['ETH_0_1']?.address ?? 'no address')
    expect(await textOf(wallet, '.send-from')).toContain(from['ETH_0_1']?.label ?? 'no label')
    expect(await textOf(wallet, '.send-unit')).toBe('ETH')

    // A name of Orivon's own ENS: the account in full in EIP-55 case, who answered, and its words that it is not proven.
    await lookUp(wallet, 'pay.eth')
    expect(await cardOf(wallet)).toEqual({ name: 'pay.eth', account: CHECKSUMMED, by: 'fixture', proof: NOT_PROVEN_FIXTURE, caution: '' })
    expect(await continueOff(wallet)).toBe(true)
    await wallet.fill('#send-amount', '0.01')
    expect(await continueOff(wallet)).toBe(false)

    // Copy puts the account on the clipboard.
    await wallet.click('.send-card .send-card-account button')
    expect(await waitFor(async () => (await textOf(wallet, '.send-card .send-card-account button')) === 'Copied', 10_000)).toBe(true)
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(CHECKSUMMED)

    // Editing the text clears the answer until the next one; the amount stays.
    await wallet.fill('#send-to', 'pay.et')
    expect(await wallet.locator('.send-card').count()).toBe(0)
    expect(await continueOff(wallet)).toBe(true)
    expect(await wallet.inputValue('#send-amount')).toBe('0.01')
    await lookUp(wallet, 'pay.eth')
    expect((await cardOf(wallet)).account).toBe(CHECKSUMMED)

    // The asset decides the coin: the same name on Bitcoin is its Bitcoin address, looked up after the pause, with no Enter.
    await wallet.selectOption('#send-asset', 'BTC')
    expect(await wallet.locator('.send-card').count()).toBe(0)
    expect(await continueOff(wallet)).toBe(true)
    await wallet.waitForSelector('.send-card, .send-refusal')
    expect(await cardOf(wallet)).toMatchObject({ name: 'pay.eth', account: BITCOIN, proof: NOT_PROVEN_FIXTURE })
    expect(await textOf(wallet, '.send-unit')).toBe('BTC')
    // No installed Account holds a Bitcoin key and the built-in one holds none: the form says no account can send Bitcoin, and Continue stays off.
    expect(from['BTC_0_1']).toBeUndefined()
    expect(await textOf(wallet, '.send-from')).toBe('No account can send Bitcoin yet. Create or import one under Accounts.')
    expect(await continueOff(wallet)).toBe(true)
    await wallet.selectOption('#send-asset', 'ETH')
    await wallet.waitForSelector('.send-card, .send-refusal')
    expect((await cardOf(wallet)).account).toBe(CHECKSUMMED)

    // A name of an installed name resolver: its own row's name and words, never proven whatever the resolver wrote.
    await lookUp(wallet, 'shop.fixturens')
    expect(await cardOf(wallet)).toEqual({ name: 'shop.fixturens', account: SHOP, by: 'Fixture names', proof: NOT_PROVEN_RESOLVER, caution: '' })

    // A name with a capital letter is looked up as it is typed, with a caution for the characters that look like others.
    await lookUp(wallet, 'Pay.eth')
    expect(await cardOf(wallet)).toMatchObject({ name: 'Pay.eth', account: CHECKSUMMED, caution: CAUTION })

    // A name that holds no account of the coin, and a name of an ending nothing serves.
    await lookUp(wallet, 'nobody.eth')
    expect(await wallet.locator('.send-card').count()).toBe(0)
    expect(await textOf(wallet, '.send-refusal')).toBe('nobody.eth has no Ethereum account, so nothing can be sent to it.')
    expect(await continueOff(wallet)).toBe(true)
    await lookUp(wallet, 'shop.nothing')
    expect(await textOf(wallet, '.send-refusal')).toBe('Nobody answered which account shop.nothing is paid to. No resolver you have answers names ending in .nothing, or the first one is off or not working.')
    expect(await continueOff(wallet)).toBe(true)

    // An address that is typed is judged by main: each mistake in its own sentence, never an answer.
    await lookUp(wallet, WRONG_CHECKSUM)
    expect(await textOf(wallet, '.send-refusal')).toBe('This address has a mistake in its capital letters (its checksum), so it may be mistyped. Check it, or paste it again.')
    expect(await continueOff(wallet)).toBe(true)
    await lookUp(wallet, ZERO)
    expect(await textOf(wallet, '.send-refusal')).toBe('This is the zero address. Money sent there is lost to everyone, so Orivon does not send to it.')
    expect(await continueOff(wallet)).toBe(true)
    await lookUp(wallet, BITCOIN)
    expect(await textOf(wallet, '.send-refusal')).toBe('This is a Bitcoin address, and you are sending ETH. Choose BTC, or type an Ethereum address.')
    expect(await continueOff(wallet)).toBe(true)
    await wallet.selectOption('#send-asset', 'USDC')
    await lookUp(wallet, USDC_CONTRACT)
    expect(await textOf(wallet, '.send-refusal')).toBe('This is the address of the USDC contract, not an account. Whatever is sent there cannot be taken back, so Orivon does not send to it.')
    expect(await continueOff(wallet)).toBe(true)
    await wallet.selectOption('#send-asset', 'ETH')

    // An address in lower case is taken and shown in EIP-55 case, as an address the person typed: nobody answered it.
    await lookUp(wallet, LOWER)
    expect(await cardOf(wallet)).toEqual({ name: '', account: CHECKSUMMED, by: '', proof: '', caution: '' })
    expect(await textOf(wallet, '.send-card')).toContain('An address you typed')

    // Continue on `pay.eth`: the payment sheet opens on this tab, asked by Your wallet, with the name and the same account in full.
    await lookUp(wallet, 'pay.eth')
    expect((await cardOf(wallet)).account).toBe(CHECKSUMMED)
    await wallet.click('#send-continue')
    const sheet = await waitConfirm(app)
    await settledSheet(sheet)
    const said = await readConfirm(sheet)
    expect(said.asker).toContain('Your wallet')
    expect(said.asks).toBe('asks you to send 0.01 ETH')
    expect(said.shellRows).toEqual(['Amount: 0.01 ETH', 'Paid to: pay.eth', `Account: ${CHECKSUMMED}`, 'Answered by: fixture', 'Proof: Not proven: the answer is the word of whoever answered'])
    expect(said.chips).toEqual(['Name answer not proven'])
    expect(await textOf(wallet, '.send-status')).toBe('Waiting for your answer in the payment sheet.')
    expect(await continueOff(wallet)).toBe(true)

    // Cancel ends it: nothing was signed, and the page says so.
    await pressReject(sheet)
    expect(await waitFor(async () => await confirmGone(app as ElectronApplication), 30_000)).toBe(true)
    expect(await waitFor(async () => (await textOf(wallet, '.send-status')) === 'The send was cancelled. Nothing was sent.', 15_000)).toBe(true)
    const log = join(await app.evaluate(({ app: electron }) => electron.getPath('userData')), 'wallet', 'signing-log.jsonl')
    expect(existsSync(log) ? readFileSync(log, 'utf8').trim() : '').toBe('')

    // The lookup is held only while its send runs, not dropped by the send's end: the card still stands, and Continue sends from it again.
    expect(await cardOf(wallet)).toMatchObject({ name: 'pay.eth', account: CHECKSUMMED })
    expect(await continueOff(wallet)).toBe(false)
    await wallet.click('#send-continue')
    const again = await waitConfirm(app)
    await settledSheet(again)
    expect((await readConfirm(again)).shellRows).toContain(`Account: ${CHECKSUMMED}`)
    await pressReject(again)
    expect(await waitFor(async () => await confirmGone(app as ElectronApplication), 30_000)).toBe(true)
    expect(await waitFor(async () => (await textOf(wallet, '.send-status')) === 'The send was cancelled. Nothing was sent.', 15_000)).toBe(true)

    // The report counts how the lookups and the two sends ended, one key for each ending, and holds neither a name nor an account.
    const { text, sends } = await reportOf(app, chrome)
    expect(sends).toEqual({ ...Object.fromEntries(SEND_ENDINGS.map((ending) => [ending, 0])), lookupAnswered: 7, lookupNoAccount: 1, lookupUnavailable: 1, typedRefused: 4, typedTaken: 1, begun: 2, sendDeclined: 2 })
    // The installed resolver's namespace alone is named by the report's name router (a top-level domain on the integration path, the built-in Chromium row of its
    // group) and by its host's own lines, which no send wrote; no line names a name, an account or the ending of a send.
    const hits = (secret: string): string[] => `${text}\n${mainOutput(app as ElectronApplication)}`.split('\n').filter((line) => line.toLowerCase().includes(secret.toLowerCase())).map((line) => line.trim().slice(0, 160))
    for (const secret of ['pay.eth', 'nobody.eth', 'shop.fixturens', CHECKSUMMED, LOWER, SHOP, SHOP.toLowerCase(), BITCOIN]) expect(hits(secret), secret).toEqual([])
    expect(hits('fixturens').filter((line) => !/^"fixturens",?$|builtin:chromium-fixturens|integration-host fixturens/.test(line)), 'fixturens').toEqual([])
  } finally {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    await sending.close()
  }
}, QA_TEST_TIMEOUT_MS * 10)

it('names the Bitcoin account that pays a Bitcoin send, its address and where it comes from, and Continue turns on once a recipient and an amount stand', async () => {
  const sending = await startSendRig(rpc.url, {}, { fixtures: true, bitcoin: true })
  let app: ElectronApplication | undefined
  try {
    const profile = await sending.install()
    app = await sending.launch(profile)
    const wallet = await openSendView(app, findChrome(app), '/send', sending.lines)

    // The one Account holds both kinds of key, so both coins are paid from it, each from its own address.
    const context = await ask(wallet, { type: 'send.context' })
    const from = context['from'] as Record<string, { label: string, address: string }>
    expect(from['ETH_0_1']).toEqual({ label: FIXTURE_ACCOUNT_LINE, address: FIXTURE_ADDRESS })
    expect(from['BTC_0_1']).toEqual({ label: FIXTURE_ACCOUNT_LINE, address: FIXTURE_BTC_ADDRESS })
    expect((context['assets'] as Array<{ id: string }>).map((asset) => asset.id)).toContain('BTC')
    expect(await textOf(wallet, '.send-from')).toContain(FIXTURE_ADDRESS)

    // The asset decides the coin and the line it pays from: the Account in full, and no word that no account can send.
    await wallet.selectOption('#send-asset', 'BTC')
    expect(await textOf(wallet, '.send-unit')).toBe('BTC')
    expect(await textOf(wallet, '.send-from')).toContain(FIXTURE_BTC_ADDRESS)
    expect(await textOf(wallet, '.send-from')).toContain(FIXTURE_ACCOUNT_LINE)
    expect(await textOf(wallet, '.send-from')).not.toContain('No account can send')
    expect(await continueOff(wallet)).toBe(true)

    // The name on Bitcoin is its Bitcoin address; Continue needs the amount as well, and then turns on.
    await lookUp(wallet, 'pay.eth')
    expect(await cardOf(wallet)).toMatchObject({ name: 'pay.eth', account: BITCOIN })
    expect(await continueOff(wallet)).toBe(true)
    await wallet.fill('#send-amount', '0.001')
    expect(await continueOff(wallet)).toBe(false)

    // The line follows the asset back to Ethereum.
    await wallet.selectOption('#send-asset', 'ETH')
    expect(await textOf(wallet, '.send-from')).toContain(FIXTURE_ADDRESS)
    expect(await textOf(wallet, '.send-from')).not.toContain(FIXTURE_BTC_ADDRESS)
  } finally {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    await sending.close()
  }
}, QA_TEST_TIMEOUT_MS * 5)

it('in a private window draws one notice in place of the form, whether or not the Account is allowed there, and main answers no send request', async () => {
  for (const allowed of [false, true]) {
    const { app, chrome } = await launchPrivateWithWallet(allowed, { env: { ORIVON_TEST_PASSWORD_KEYRING: '1', ORIVON_TEST_WALLET_MNEMONIC: TEST_PHRASE } })
    try {
      const page = await openWallet(app, chrome)
      await page.waitForSelector('.private-words')
      expect(await textOf(page, '.private-words')).toBe(PRIVATE_WORDS)
      expect(await page.locator('#send-to, #send-amount, #send-asset, #send-continue').count()).toBe(0)
      expect(await page.locator('.side-item[aria-current="page"]').allTextContents()).toEqual(['Send'])
      for (const command of [
        { type: 'send.context' },
        { type: 'send.lookup', text: HARDHAT_0, asset: 'ETH' },
        { type: 'send.begin', id: 'a', asset: 'ETH', amount: '1' },
        { type: 'send.status', sendId: 'a' }
      ]) expect(await ask(page, command), `${String(command.type)} with the Account ${allowed ? 'allowed' : 'not allowed'}`).toEqual({ ok: false, reason: 'private' })
    } finally {
      await closeElectron(app)
    }
  }
}, QA_TEST_TIMEOUT_MS * 3)
