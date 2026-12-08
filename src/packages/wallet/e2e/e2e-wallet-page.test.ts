// The wallet page, orivon://wallet, and the wallet package's panel it points to. The page holds no recovery phrase: it lists the Saved passwords card, says where the Accounts that keep a phrase
// are set up, and shows the notices about the file of saved Account keys, the addresses sites are given, the send form and the connections file. A phrase is made, imported, shown after its own
// press and backed up in the panel of the wallet package's Account, opened from the Accounts list of the Integrations page; no word of one reaches another frame, a file of the profile, the log
// or the report. Unknown routes (the removed import view among them) show the accounts, an address never starts a flow, and a private window lists no card and refuses what reads or changes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-wallet-page.test.ts
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ACCOUNTS_ELSEWHERE, SITES_PRIVATE } from '../../../renderer/pages/wallet/words.js'
import { SEND_PRIVATE_WORDS } from '../../../renderer/pages/wallet/views/send-words.js'
import { MAIN_ACCOUNT, WALLET_ACCOUNT_NAME, accountsOf as walletAccountsOf, closeSetup, filesHolding, launchWallet, openSetup, startWalletSetup } from '../../../../test/integrations/wallet-package-support.js'
import type { WalletSetup } from '../../../../test/integrations/wallet-package-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, readQuestion, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { rowNamed } from '../../../../test/support/integrations-page-support.js'
import { launchPrivateWithWallet } from '../../../../test/support/wallet-types-support.js'
import { startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'

const TEST_PHRASE = 'test test test test test test test test test test test junk'
const PHRASE_B = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
/** Twelve words of the list whose checksum fails. */
const BAD_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon'
const FAKE_KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const NO_TEST_PHRASE = { ORIVON_TEST_WALLET_MNEMONIC: '' }
/** The first Ethereum address of the test phrase, which the test Account pays from. */
const HARDHAT_0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
/** Words of the phrase imported below that no log line of the browser has a reason to hold. */
const DISTINCT = ['winner', 'sausage', 'useful', 'yellow']
/** Twelve words of the wordlist, as the panel draws a phrase. */
const TWELVE_WORDS = /^(?:[a-z]+ ){11}[a-z]+$/

let setup: WalletSetup

beforeAll(async () => { setup = await startWalletSetup() }, 180_000)

afterAll(async () => {
  await setup?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Orivon = { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }
const ask = async (page: Page, command: Record<string, unknown>): Promise<Record<string, unknown>> =>
  await page.evaluate(async (sent) => await (window as unknown as Orivon).orivonInternal.request('wallet', sent), command) as Record<string, unknown>

async function openWallet (app: ElectronApplication, chrome: Page, path = '/'): Promise<Page> {
  await chrome.evaluate((at) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet', at) }, path)
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://wallet') && !window.isClosed()))).toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://wallet') && !window.isClosed()) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector('.view h2')
  return page
}

/** The accounts the wallet page lists in its own right (the Saved passwords card), as main sends them. */
const pageAccounts = async (page: Page): Promise<Array<{ id: string, kind: string, name: string }>> => (await ask(page, { type: 'list' }))['accounts'] as Array<{ id: string, kind: string, name: string }>
const userDataOf = async (app: ElectronApplication): Promise<string> => await app.evaluate(({ app: electron }) => electron.getPath('userData'))

const card = (page: Page, name: string) => page.locator('.acard', { has: page.locator('.acard-name', { hasText: name }) })
const questionPanels = (app: ElectronApplication): number => app.windows().filter((window) => window.url().includes('overlay=question') && !window.isClosed()).length
const SET_ASIDE_PRESS = 'Set aside and start again (press twice)'

/** The text of the report's preview after the person describes a problem, which carries the log of the launch. */
async function reportText (app: ElectronApplication, chrome: Page, what: string): Promise<string> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await report.waitForSelector('#report-what')
  await report.fill('#report-what', what)
  expect(await waitFor(async () => (await report.locator('#report-preview').textContent() ?? '').includes(what))).toBe(true)
  return await report.locator('#report-preview').textContent() ?? ''
}

it('lists the Saved passwords card and says where recovery phrases are kept, and the wallet package\'s panel makes, imports, shows after its own press and backs up accounts, listed where Accounts are', async () => {
  const run = await launchWallet(setup, { keyring: true })
  try {
    const { app, chrome, userData } = run
    expect(await waitFor(async () => (await walletAccountsOf(app)).length === 1, 60_000)).toBe(true)

    // The wallet page holds no phrase: the Saved passwords card, and the line that says where the Accounts that keep one are set up.
    const page = await openWallet(app, chrome)
    expect(await page.title()).toBe('Wallet')
    expect(page.url()).toBe('orivon://wallet/')
    expect(await page.locator('.view > .muted').first().textContent()).toBe(ACCOUNTS_ELSEWHERE)
    const vault = card(page, 'Saved passwords')
    expect(await vault.locator('.acard-type').textContent()).toContain('Saved passwords')
    expect(await vault.locator('.acard-actions .btn').allTextContents()).toEqual(['Open Saved passwords'])
    expect(await page.locator('.acard').count()).toBe(1)
    expect(await page.getByRole('button', { name: 'Create account' }).count()).toBe(0)
    expect(await page.getByRole('link', { name: 'Import recovery phrase' }).count()).toBe(0)
    expect((await pageAccounts(page)).map((account) => account.kind)).toEqual(['vault'])

    // The panel of the wallet package's Account, opened from its row: it already holds the account the first run made.
    const { sheet, panel, settings } = await openSetup(run)
    expect(await panel.locator('#accounts li').count()).toBe(1)
    expect(await panel.locator('.phrase').count(), 'no word is drawn until the person asks').toBe(0)

    // Create: a name, and the account is made and kept; its phrase is not shown until the person asks for it.
    await panel.getByLabel('Account name').fill('Everyday')
    await panel.getByRole('button', { name: 'Create an account' }).click()
    expect(await waitFor(async () => (await walletAccountsOf(app)).some((account) => account.label === 'Everyday'), 30_000)).toBe(true)
    expect(await panel.locator('#notice').textContent()).toBe('Account created. Back up its recovery phrase now.')
    expect((await walletAccountsOf(app)).find((account) => account.label === 'Everyday')?.backedUp).toBe(false)
    expect(await panel.locator('.phrase').count()).toBe(0)

    // Import: a phrase that is not one is refused in the panel's words and keeps nothing; a valid one is kept as backed up, and the panel keeps none of what was typed.
    await panel.getByLabel('Account name').fill('Refused')
    await panel.getByLabel('Recovery phrase to import').fill(BAD_PHRASE)
    await panel.getByRole('button', { name: 'Import this phrase' }).click()
    expect(await waitFor(async () => ((await panel.locator('#notice').textContent()) ?? '').startsWith('That is not a valid recovery phrase'), 30_000)).toBe(true)
    expect((await walletAccountsOf(app)).some((account) => account.label === 'Refused')).toBe(false)
    await panel.getByLabel('Account name').fill('Savings')
    await panel.getByLabel('Recovery phrase to import').fill(PHRASE_B)
    await panel.getByRole('button', { name: 'Import this phrase' }).click()
    expect(await waitFor(async () => ((await panel.locator('#notice').textContent()) ?? '') === 'Account imported.', 30_000)).toBe(true)
    expect(await panel.getByLabel('Recovery phrase to import').inputValue()).toBe('')
    expect((await walletAccountsOf(app)).find((account) => account.label === 'Savings')).toMatchObject({ backedUp: true, state: 'ready' })

    // Show: behind its own press, in the panel's frame only, gone on Hide; "I wrote it down" marks the account backed up and takes the words away.
    const everyday = panel.locator('#accounts li', { hasText: 'Everyday' })
    await everyday.getByRole('button', { name: 'Show recovery phrase' }).click()
    await panel.waitForSelector('.phrase')
    const made = (await panel.locator('.phrase').textContent()) ?? ''
    expect(made).toMatch(TWELVE_WORDS)
    for (const other of [sheet, settings, chrome, page]) expect(await other.content(), 'the phrase is in no frame but the panel\'s').not.toContain(made)
    await everyday.getByRole('button', { name: 'Hide' }).click()
    expect(await panel.locator('.phrase').count()).toBe(0)
    await everyday.getByRole('button', { name: 'Show recovery phrase' }).click()
    await everyday.getByRole('button', { name: 'I wrote it down' }).click()
    expect(await waitFor(async () => (await walletAccountsOf(app)).find((account) => account.label === 'Everyday')?.backedUp === true, 20_000)).toBe(true)
    expect(await panel.locator('.phrase').count()).toBe(0)
    const savings = panel.locator('#accounts li', { hasText: 'Savings' })
    await savings.getByRole('button', { name: 'Show recovery phrase' }).click()
    await panel.waitForSelector('.phrase')
    expect(await panel.locator('.phrase').textContent()).toBe(PHRASE_B)
    await closeSetup(run, sheet)

    // The accounts are listed where Accounts are, not on the wallet page, and the three of them are the wallet package's.
    expect((await walletAccountsOf(app)).map((account) => account.label).sort()).toEqual(['Everyday', MAIN_ACCOUNT, 'Savings'].sort())
    expect(await rowNamed(settings, 'Orivon Wallet').getByRole('button', { name: /^Open: Orivon Wallet$/ }).count()).toBe(1)
    expect((await pageAccounts(page)).map((account) => account.kind)).toEqual(['vault'])

    // At rest no file of the profile holds a phrase, and no word of one is in the log or the report.
    expect(filesHolding(userData, PHRASE_B)).toEqual([])
    expect(filesHolding(userData, made)).toEqual([])
    const text = `${await reportText(app, chrome, 'A problem with an account')}\n${mainOutput(app)}`
    for (const word of DISTINCT) expect(text, word).not.toMatch(new RegExp(`\\b${word}\\b`))
    expect(text).not.toContain(made)
    expect(text).not.toContain('uncaught exception')
  } finally {
    await closeElectron(run.app)
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('reads the address for the place only: an unknown route shows the accounts, the removed import view among them, and an address fills nothing in', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING })
  try {
    const page = await openWallet(app, chrome, '/settings')
    expect(await page.locator('.view h2').first().textContent()).toBe('Accounts')
    expect(await waitFor(() => page.url() === 'orivon://wallet/accounts')).toBe(true)
    expect(await page.locator('.side-item[aria-current="page"]').textContent()).toBe('Accounts')

    await openWallet(app, chrome, `/import?words=${encodeURIComponent(PHRASE_B)}&label=Theirs`)
    expect(await waitFor(() => page.url() === 'orivon://wallet/accounts')).toBe(true)
    expect(await page.locator('#import-words, #import-name, #create-name').count()).toBe(0)
    expect(await page.content()).not.toContain('sausage')

    await openWallet(app, chrome, '/accounts/not-an-account')
    await page.waitForSelector('.accounts')
    expect(await waitFor(() => page.url() === 'orivon://wallet/accounts')).toBe(true)

    // An address that names an account only selects it: nothing is asked and no phrase is shown.
    const id = (await pageAccounts(page))[0]?.id ?? ''
    await openWallet(app, chrome, `/accounts/${id}?reveal=1#backup`)
    await page.waitForSelector('h2.acard-name')
    await delay(600)
    expect(await page.locator('.reveal, .create').count()).toBe(0)
    expect(questionPanels(app)).toBe(0)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

const SET_KEYS_ASIDE = 'Set the saved Account keys aside and start again...'

it('leaves a file of saved Account keys of another version as it is, names the copy it kept, and moves it aside only after a double press', async () => {
  const newer = '{"version":2,"pins":{"integration:https://future.example#keys":{}}}'
  const { app, chrome } = await launchShell({
    env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE },
    seedProfile: (dir) => {
      mkdirSync(join(dir, 'wallet'), { recursive: true })
      writeFileSync(join(dir, 'wallet', 'account-keys.json'), newer)
    }
  })
  try {
    const home = await userDataOf(app)
    const file = join(home, 'wallet', 'account-keys.json')
    const copies = (): string[] => readdirSync(join(home, 'wallet')).filter((name) => name.startsWith('account-keys.json.unreadable-'))
    const page = await openWallet(app, chrome)
    const banner = page.locator('.view .banner.error')
    await banner.waitFor()
    expect(copies()).toHaveLength(1)
    expect(readFileSync(join(home, 'wallet', copies()[0] ?? ''), 'utf8')).toBe(newer)
    expect(readFileSync(file, 'utf8')).toBe(newer)
    const words = (await banner.locator('p').textContent()) ?? ''
    expect(words).toContain('The file of keys saved for installed Accounts is not one this version of Orivon can read')
    expect(words).toContain(`a copy was kept in the wallet folder of your profile as ${copies()[0] ?? ''}`)
    // The Saved passwords card is not held back by it.
    expect(await card(page, 'Saved passwords').count()).toBe(1)

    await banner.getByRole('button', { name: SET_KEYS_ASIDE }).click()
    const question = await waitQuestion(app)
    const text = await readQuestion(question)
    expect(text).toMatchObject({ title: 'Set the saved Account keys aside and start again?', buttons: ['Cancel', SET_ASIDE_PRESS], warning: true })
    expect(text.message).toContain('first key it answers')
    await answerQuestion(app, 'Cancel')
    await delay(600)
    expect(readFileSync(file, 'utf8')).toBe(newer)
    expect(await banner.count()).toBe(1)

    await banner.getByRole('button', { name: SET_KEYS_ASIDE }).click()
    await answerQuestion(app, SET_ASIDE_PRESS)
    await banner.waitFor({ state: 'detached' })
    expect(existsSync(file)).toBe(false)
    expect(copies()).toHaveLength(1)
    expect(readFileSync(join(home, 'wallet', copies()[0] ?? ''), 'utf8')).toBe(newer)
    expect(await page.locator('.banner.info').allTextContents()).toEqual([`A file of saved Account keys that this version of Orivon could not read is kept in the wallet folder of your profile as ${copies()[0] ?? ''}. A version that can read it can use it again.`])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('says how many saved keys of Accounts that are not installed are kept for now, while a copy of a file of the installed integrations stands set aside', async () => {
  const key = Array.from({ length: 33 }, (_unused, at) => (at + 1).toString(16).padStart(2, '0')).join('')
  const { app, chrome } = await launchShell({
    env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE },
    seedProfile: (dir) => {
      mkdirSync(join(dir, 'wallet'), { recursive: true })
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'wallet', 'account-keys.json'), JSON.stringify({ version: 1, pins: { 'integration:https://gone.example#keys': { 'one\nsecp256k1-ecdsa\nm/9\'/0\'/0\'/0/0': key } }, changed: [] }))
      writeFileSync(join(dir, 'integrations', 'installed.json.corrupt'), '{ cut')
    }
  })
  try {
    const page = await openWallet(app, chrome)
    await page.waitForSelector('.acard')
    const notes = await page.locator('.banner.info').allTextContents()
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('The saved keys of one Account that is no longer installed are kept for now')
    expect(notes[0]).toContain('a copy of such a file was set aside')
    // Nothing is taken from the file: the Account stays pinned to the key it answered.
    const kept = JSON.parse(readFileSync(join(await userDataOf(app), 'wallet', 'account-keys.json'), 'utf8')) as { pins: Record<string, unknown> }
    expect(Object.keys(kept.pins)).toEqual(['integration:https://gone.example#keys'])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('in a private window lists no card, draws a notice for the addresses, activity and send views, and refuses what reads or changes, whether the Account may be used there or not', async () => {
  for (const allowed of [false, true]) {
    const { app, chrome } = await launchPrivateWithWallet(allowed, { env: { ...FAKE_KEYRING, ORIVON_TEST_WALLET_MNEMONIC: TEST_PHRASE } })
    try {
      const page = await openWallet(app, chrome)
      expect(await page.locator('.acard').count()).toBe(0)
      expect(await ask(page, { type: 'list' })).toEqual({ accounts: [] })
      expect(await ask(page, { type: 'startKeysAgain' })).toEqual({ ok: false, reason: 'private' })
      expect(await ask(page, { type: 'send.context' })).toEqual({ ok: false, reason: 'private' })
      expect(await ask(page, { type: 'send.lookup', text: HARDHAT_0, asset: 'ETH' })).toEqual({ ok: false, reason: 'private' })
      // The page takes no phrase any more: a request that carries one is no request.
      expect(await ask(page, { type: 'import', words: PHRASE_B })).toBeUndefined()
      for (const place of ['/addresses', '/activity']) {
        await openWallet(app, chrome, place)
        expect(await page.locator('.private-words').textContent(), place).toBe(SITES_PRIVATE)
      }
      await openWallet(app, chrome, '/send')
      expect(await page.locator('.private-words').textContent()).toBe(SEND_PRIVATE_WORDS)
    } finally {
      await closeElectron(app)
    }
  }
}, QA_TEST_TIMEOUT_MS * 3)

/** What points the browser's Ethereum at a chain served here, as the specs of the payments do. */
const ethereumAt = (url: string): Record<string, string> => ({ ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: url })

it('answers the send form from main: the assets, the lines it pays from, a typed address held under an id and a name nothing serves, and the report counts them without the words', async () => {
  const rpc = await startEthRpcFixture()
  const { app, chrome } = await launchShell({ env: { ...FAKE_KEYRING, ...ethereumAt(rpc.url) } })
  try {
    const page = await openWallet(app, chrome)
    let context = await ask(page, { type: 'send.context' })
    // The lines the form pays from come from the wallet's Address lists, which the wallet package's first start describes some seconds in.
    expect(await waitFor(async () => { context = await ask(page, { type: 'send.context' }); const lines = context['from'] as Record<string, unknown> | undefined; return lines?.['ETH_0_1'] !== undefined && lines['BTC_0_1'] !== undefined }, 60_000), JSON.stringify(context['from'])).toBe(true)
    expect((context['assets'] as Array<{ id: string }>).map((asset) => asset.id)).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'BTC'])
    expect(context['isPrivate']).toBe(false)
    const from = context['from'] as Record<string, { label: string, address: string }>
    expect(from['ETH_0_1']).toEqual({ label: WALLET_ACCOUNT_NAME, address: HARDHAT_0 })
    expect(from['BTC_0_1']?.address).toMatch(/^bc1q/)

    const typed = await ask(page, { type: 'send.lookup', text: HARDHAT_0.toLowerCase(), asset: 'ETH' })
    expect(typed).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), text: HARDHAT_0, account: HARDHAT_0, proven: false, kind: 'typed' })
    expect(await ask(page, { type: 'send.lookup', text: 'shop.nothing', asset: 'ETH' })).toEqual({ refused: 'unavailable' })
    expect(await ask(page, { type: 'send.lookup', text: HARDHAT_0, asset: 'DOGE' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask(page, { type: 'send.nothing' })).toBeUndefined()

    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
    const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
    await report.waitForSelector('#report-what')
    await report.fill('#report-what', 'A problem with a send')
    expect(await waitFor(async () => (await report.locator('#report-preview').textContent() ?? '').includes('A problem with a send'))).toBe(true)
    const text = await report.locator('#report-preview').textContent() ?? ''
    const shown = JSON.parse(text) as { diagnostics: { browser: { walletSends: Record<string, number> } }, log: unknown }
    expect(shown.diagnostics.browser.walletSends).toMatchObject({ typedTaken: 1, lookupUnavailable: 1, lookupAnswered: 0, begun: 0 })
    // The log names the sends by their number in this launch and says how they ended, and the report holds neither the name nor the account.
    expect(JSON.stringify(shown.log)).toContain('[wallet] send #2: unavailable')
    expect(`${text}\n${mainOutput(app)}`).not.toMatch(/shop\.nothing|f39fd6e51aad88f6f4ce6ab8827279cfffb92266/i)
  } finally {
    await closeElectron(app)
    await rpc.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('offers the send form Bitcoin alone while the browser\'s Ethereum cannot be read, and refuses an Ethereum asset by its fixed words', async () => {
  const unreachable = await startEthRpcFixture()
  const { url } = unreachable
  await unreachable.close()
  const { app, chrome } = await launchShell({ env: { ...FAKE_KEYRING, ...ethereumAt(url) } })
  try {
    const page = await openWallet(app, chrome)
    const context = await ask(page, { type: 'send.context' })
    expect((context['assets'] as Array<{ id: string }>).map((asset) => asset.id)).toEqual(['BTC'])
    expect(await ask(page, { type: 'send.lookup', text: HARDHAT_0, asset: 'ETH' })).toEqual({ ok: false, reason: 'invalid-request' })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

const ASIDE_COPY = /^connections\.set-aside-\d+\.json$/
/** An item of the connections file that names a site and is in a form this build does not know, and one that names nothing. */
const KEPT_ITEM = '{"principal":"https://shop.example","code":"ETH_0_1","connectedAt":1,"how":"trusted","switchedOff":["sign"]}'
const seedConnections = (text: string) => async (dir: string): Promise<void> => {
  await mkdir(join(dir, 'wallet'), { recursive: true })
  await writeFile(join(dir, 'wallet', 'connections.json'), text)
}
const setAsideCopies = (userData: string): string[] => readdirSync(join(userData, 'wallet')).filter((name) => ASIDE_COPY.test(name))

const CARRIED_RECORD = '{"principal":"https://other.example","code":"ETH_0_1","connectedAt":1,"how":"asked","switchedOff":["sign"],"future":1}'

it('lists what the connections file keeps and does not use, and takes it out only after a double press, having copied the file first', async () => {
  const file = `{"version":1,"paused":true,"records":[${KEPT_ITEM},7,${CARRIED_RECORD}]}`
  const { app, chrome } = await launchShell({ seedProfile: seedConnections(file) })
  try {
    const userData = await userDataOf(app)
    const path = join(userData, 'wallet', 'connections.json')
    const page = await openWallet(app, chrome, '/connections')
    await page.waitForSelector('.unread')
    expect(await page.locator('.unread h3').textContent()).toBe('Items Orivon does not use')
    expect(await page.locator('.unread-words').textContent()).toMatch(/holds 4 items .* no site is connected on its own/)
    expect(await page.locator('.unread-items li').allTextContents()).toEqual([
      'https://shop.example is in a form this version does not know',
      'no site that can be told is in a form this version does not know',
      'https://other.example has a key this version does not know',
      'the file itself has a member this version does not know'
    ])

    await page.getByRole('button', { name: 'Set these items aside...' }).click()
    const asked = await readQuestion(await waitQuestion(app))
    expect(asked.title).toBe('Set these items aside?')
    expect(asked.message).toMatch(/copies the file first/)
    expect(asked.message).toMatch(/Level 4/)
    await answerQuestion(app, 'Cancel')
    await page.getByRole('button', { name: 'Set these items aside...' }).waitFor()
    expect(readFileSync(path, 'utf8')).toBe(file)
    expect(setAsideCopies(userData)).toEqual([])

    await page.getByRole('button', { name: 'Set these items aside...' }).click()
    await answerQuestion(app, 'Set aside (press twice)')
    await page.locator('.unread-done').waitFor()
    const [copy] = setAsideCopies(userData)
    expect(copy).toBeDefined()
    expect(await page.locator('.unread-done').textContent()).toBe(`Set aside 4 items. A copy of the whole file is kept as ${copy ?? ''} in the wallet folder of your profile.`)
    expect(readFileSync(join(userData, 'wallet', copy ?? ''), 'utf8')).toBe(file)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, records: [{ principal: 'https://other.example', code: 'ETH_0_1', connectedAt: 1, how: 'asked', switchedOff: ['sign'] }] })
    expect(await page.locator('.unread').count()).toBe(0)
    await page.waitForSelector('.unread-copies')
    expect(await page.locator('.unread-copies').textContent()).toContain(copy ?? '')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('says a connections file it cannot read at all, and starts a new one only after a double press, having copied the old one first', async () => {
  const file = '{"version":2,"records":[]}'
  const { app, chrome } = await launchShell({ seedProfile: seedConnections(file) })
  try {
    const userData = await userDataOf(app)
    const path = join(userData, 'wallet', 'connections.json')
    const page = await openWallet(app, chrome, '/connections')
    await page.waitForSelector('.unread')
    expect(await page.locator('.unread h3').textContent()).toBe('The connections file cannot be read')
    expect(await page.locator('.unread-words').textContent()).toMatch(/only until it restarts/)
    expect(readFileSync(path, 'utf8')).toBe(file)

    await page.getByRole('button', { name: 'Set the file aside...' }).click()
    expect((await readQuestion(await waitQuestion(app))).title).toBe('Set the connections file aside?')
    await answerQuestion(app, 'Set aside (press twice)')
    await page.locator('.unread-done').waitFor()
    const [copy] = setAsideCopies(userData)
    expect(await page.locator('.unread-done').textContent()).toBe(`The connections file was set aside and a new one started. A copy of the whole file is kept as ${copy ?? ''} in the wallet folder of your profile.`)
    expect(readFileSync(join(userData, 'wallet', copy ?? ''), 'utf8')).toBe(file)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, records: [] })
    expect(await page.locator('.unread').count()).toBe(0)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
