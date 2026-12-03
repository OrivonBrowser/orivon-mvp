// The wallet page, orivon://wallet: the accounts of this profile, a new account, an imported phrase, a phrase shown after a
// double press and copied for thirty seconds, an account backed up and removed. With the test build's fake keyring the
// accounts are kept in the keystore file, sealed; the launch's own test phrase is an account that lasts until Orivon
// closes. Unknown routes show the accounts, an address never fills a phrase in, and a private window shows the wallet
// only when the person allowed it there. No word of a phrase reaches the log or the report.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-wallet-page.test.ts
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { createFakeKeyring } from '../../src/main/passwords/dev-password-storage.js'
import { accountSource } from '../../src/main/wallet/builtins.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { seedInstalled } from '../support/integrations-page-support.js'
import { answerQuestion, readQuestion, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { grantCode } from '../integrations/code-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'

const TEST_PHRASE = 'test test test test test test test test test test test junk'
const PHRASE_B = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
/** Twelve words of the list whose checksum fails. */
const BAD_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon'
const FAKE_KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const NO_TEST_PHRASE = { ORIVON_TEST_WALLET_MNEMONIC: '' }
const SHOW = 'Show phrase (press twice)'
/** The first Ethereum address of the test phrase, which the test Account pays from. */
const HARDHAT_0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
/** Words of the two phrases that no log line of the browser has a reason to hold. */
const DISTINCT = ['abandon', 'winner', 'sausage', 'useful', 'yellow']

afterAll(async () => {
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

interface Held { id: string, label: string, backedUp: boolean, persisted: boolean }
const accountsOf = async (app: ElectronApplication): Promise<Held[]> => await app.evaluate(() => {
  const hook = (globalThis as unknown as { __orivonDevWallet?: { accounts: () => unknown[] } }).__orivonDevWallet
  if (hook === undefined) throw new Error('the wallet hook is not in this build -- run node scripts/build/build-e2e.mjs')
  return hook.accounts()
}) as Held[]
const outcomeOf = async (app: ElectronApplication): Promise<{ kind: string } | undefined> =>
  await app.evaluate(() => (globalThis as unknown as { __orivonDevWallet?: { outcome: () => unknown } }).__orivonDevWallet?.outcome()) as { kind: string } | undefined
const userDataOf = async (app: ElectronApplication): Promise<string> => await app.evaluate(({ app: electron }) => electron.getPath('userData'))
const clipboardOf = async (app: ElectronApplication): Promise<string> => await app.evaluate(({ clipboard }) => clipboard.readText())
const clearClipboard = async (app: ElectronApplication): Promise<void> => { await app.evaluate(({ clipboard }) => { clipboard.clear() }) }

interface Stored { version: number, accounts: Array<{ id: string, label: string, sealed: string, backedUp: boolean }> }
const keystoreIn = (userData: string): Stored => JSON.parse(readFileSync(join(userData, 'wallet', 'keystore.json'), 'utf8')) as Stored
const phraseSealed = async (sealed: string): Promise<string> => (await createFakeKeyring().decryptStringAsync(Buffer.from(sealed, 'base64'))).result

const card = (page: Page, name: string) => page.locator('.acard', { has: page.locator('.acard-name', { hasText: new RegExp(`^${name}$`) }) })
const questionPanels = (app: ElectronApplication): number => app.windows().filter((window) => window.url().includes('overlay=question') && !window.isClosed()).length
const wordsShown = async (page: Page): Promise<string[]> => await page.locator('.reveal .word-w').allTextContents()

it('creates, imports, shows, copies, backs up and removes accounts, asking from main before it shows or removes', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING })
  try {
    const userData = await userDataOf(app)
    const page = await openWallet(app, chrome)
    expect(await page.title()).toBe('Wallet')
    expect(page.url()).toBe('orivon://wallet/')

    // The launch's own phrase is an account in memory; Saved passwords is a card with no phrase to handle.
    const main = card(page, 'Main account')
    expect(await main.locator('.acard-type').textContent()).toContain('Recovery phrase on this computer')
    expect(await main.locator('.acard-chips').textContent()).toContain('Not backed up')
    expect(await main.locator('.acard-chips').textContent()).toContain('Lasts until you close Orivon')
    expect(await main.locator('.acard-actions .btn').allTextContents()).toEqual(['Back up', 'Rename', 'Remove...'])
    const vault = page.locator('.acard', { has: page.locator('.acard-name', { hasText: 'Saved passwords' }) })
    expect(await vault.locator('.acard-type').textContent()).toContain('Saved passwords')
    expect(await vault.locator('.acard-actions .btn').allTextContents()).toEqual(['Open Saved passwords'])

    // Import: a phrase that is not one is refused in the words of the page; a valid one is kept, backed up, and sealed.
    await page.getByRole('link', { name: 'Import recovery phrase' }).click()
    await page.waitForSelector('#import-words')
    expect(page.url()).toBe('orivon://wallet/import')
    await page.fill('#import-words', BAD_PHRASE)
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    expect(await page.locator('.form-error').textContent()).toBe('Not a valid recovery phrase')
    expect(await page.locator('#import-words').getAttribute('aria-invalid')).toBe('true')
    await page.fill('#import-words', PHRASE_B)
    await page.fill('#import-name', 'Savings')
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await card(page, 'Savings').waitFor()
    expect(page.url()).toBe('orivon://wallet/accounts')
    expect(await card(page, 'Savings').locator('.acard-chips').count()).toBe(0)
    const afterImport = keystoreIn(userData)
    expect(afterImport.accounts).toHaveLength(1)
    expect(await phraseSealed(afterImport.accounts[0]?.sealed ?? '')).toBe(PHRASE_B)

    // Create: the words are made by main, shown, and exactly those are sealed on "I wrote it down".
    await page.getByRole('button', { name: 'Create account' }).click()
    await page.waitForSelector('.create .word-w')
    const made = await page.locator('.create .word-w').allTextContents()
    expect(made).toHaveLength(12)
    await page.fill('#create-name', 'Everyday')
    await page.getByRole('button', { name: 'I wrote it down' }).click()
    await card(page, 'Everyday').waitFor()
    expect(await page.locator('.create').count()).toBe(0)
    const afterCreate = keystoreIn(userData)
    expect(afterCreate.accounts.map((account) => account.label)).toEqual(['Savings', 'Everyday'])
    expect(await phraseSealed(afterCreate.accounts[1]?.sealed ?? '')).toBe(made.join(' '))

    // Show: main asks with a double press, and no word is on the page until the person presses it.
    const savings = card(page, 'Savings')
    await savings.getByRole('button', { name: 'Show recovery phrase' }).click()
    const question = await waitQuestion(app)
    expect(await readQuestion(question)).toMatchObject({
      title: 'Show the recovery phrase of Savings?',
      message: 'Anyone who sees these words can take everything this account holds. Make sure nobody is watching your screen.',
      buttons: ['Cancel', SHOW], warning: true
    })
    await answerQuestion(app, 'Cancel')
    await delay(600)
    expect(await page.locator('.reveal').count()).toBe(0)

    await savings.getByRole('button', { name: 'Show recovery phrase' }).click()
    await answerQuestion(app, SHOW)
    await page.waitForSelector('.reveal .word-w')
    expect(await wordsShown(page)).toEqual(PHRASE_B.split(' '))
    await savings.getByRole('button', { name: 'Copy' }).click()
    await page.waitForFunction(() => document.querySelector('.reveal-status')?.textContent?.startsWith('Copied') === true)
    expect(await clipboardOf(app)).toBe(PHRASE_B)
    await savings.getByRole('button', { name: 'Hide' }).click()
    expect(await page.locator('.reveal').count()).toBe(0)

    // Straight through the channel, with no question answered: no word, and nothing on the clipboard.
    const id = (await accountsOf(app)).find((account) => account.label === 'Savings')?.id ?? ''
    await clearClipboard(app)
    expect(await ask(page, { type: 'copy', id })).toEqual({ ok: false, reason: 'no-reveal' })
    const straight = ask(page, { type: 'reveal', id, confirm: true })
    await answerQuestion(app, 'Cancel')
    expect(await straight).toEqual({ ok: false, reason: 'cancelled' })
    expect(await ask(page, { type: 'copy', id })).toEqual({ ok: false, reason: 'no-reveal' })
    expect(await ask(page, { type: 'backedUp', id })).toEqual({ ok: false, reason: 'no-reveal' })
    expect(await clipboardOf(app)).toBe('')

    // Back up: shown after the press, and "I wrote it down" takes the amber line away.
    await main.getByRole('button', { name: 'Back up' }).click()
    await answerQuestion(app, SHOW)
    await page.waitForSelector('.reveal .word-w')
    expect(await wordsShown(page)).toEqual(TEST_PHRASE.split(' '))
    await main.getByRole('button', { name: 'I wrote it down' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.reveal').length === 0)
    expect(await waitFor(async () => (await accountsOf(app)).find((account) => account.label === 'Main account')?.backedUp === true)).toBe(true)
    expect(await main.locator('.acard-chips').textContent()).not.toContain('Not backed up')

    // A shown phrase leaves the page when another question is asked and cancelled: Remove... on its card, and Show on another.
    await savings.getByRole('button', { name: 'Show recovery phrase' }).click()
    await answerQuestion(app, SHOW)
    await page.waitForSelector('.reveal .word-w')
    await savings.getByRole('button', { name: 'Remove...' }).click()
    await answerQuestion(app, 'Cancel')
    await page.waitForFunction(() => document.querySelectorAll('.reveal').length === 0)
    await savings.getByRole('button', { name: 'Show recovery phrase' }).click()
    await answerQuestion(app, SHOW)
    await page.waitForSelector('.reveal .word-w')
    await card(page, 'Everyday').getByRole('button', { name: 'Show recovery phrase' }).click()
    await answerQuestion(app, 'Cancel')
    await page.waitForFunction(() => document.querySelectorAll('.reveal').length === 0)

    // Remove: main asks first; Cancel keeps the account; the press removes it, and the file keeps the others.
    await savings.getByRole('button', { name: 'Remove...' }).click()
    const removal = await waitQuestion(app)
    expect(await readQuestion(removal)).toMatchObject({
      title: 'Remove Savings from this browser?',
      message: 'Sites connected to it are disconnected. Without its recovery phrase, what it holds is lost.',
      buttons: ['Cancel', 'Remove account']
    })
    await answerQuestion(app, 'Cancel')
    await delay(600)
    expect(keystoreIn(userData).accounts).toHaveLength(2)
    await savings.getByRole('button', { name: 'Remove...' }).click()
    await answerQuestion(app, 'Remove account')
    await savings.waitFor({ state: 'detached' })
    expect(keystoreIn(userData).accounts.map((account) => account.label)).toEqual(['Everyday'])

    await card(page, 'Everyday').getByRole('button', { name: 'Remove...' }).click()
    await answerQuestion(app, 'Remove account')
    await card(page, 'Everyday').waitFor({ state: 'detached' })
    expect(keystoreIn(userData)).toEqual({ version: 1, accounts: [] })

    const output = mainOutput(app)
    expect(output).not.toContain('uncaught exception')
    for (const word of DISTINCT) expect(output).not.toMatch(new RegExp(`\\b${word}\\b`))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('reads the address for the place only: an unknown route shows the accounts, and an import address fills nothing in', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING })
  try {
    const page = await openWallet(app, chrome, '/settings')
    expect(await page.locator('.view h2').first().textContent()).toBe('Accounts')
    expect(await waitFor(() => page.url() === 'orivon://wallet/accounts')).toBe(true)
    expect(await page.locator('.side-item[aria-current="page"]').textContent()).toBe('Accounts')

    await openWallet(app, chrome, `/import?words=${encodeURIComponent(PHRASE_B)}&label=Theirs`)
    await page.waitForSelector('#import-words')
    expect(await waitFor(() => page.url() === 'orivon://wallet/import')).toBe(true)
    expect(await page.inputValue('#import-words')).toBe('')
    expect(await page.inputValue('#import-name')).toBe('')

    await openWallet(app, chrome, '/accounts/not-an-account')
    await page.waitForSelector('.accounts')
    expect(await waitFor(() => page.url() === 'orivon://wallet/accounts')).toBe(true)

    // An address that names an account only selects it: nothing is asked and no phrase is shown.
    const id = (await accountsOf(app))[0]?.id ?? ''
    await openWallet(app, chrome, `/accounts/${id}?reveal=1#backup`)
    await page.waitForSelector('h2.acard-name')
    await delay(600)
    expect(await page.locator('.reveal').count()).toBe(0)
    expect(await page.locator('.create').count()).toBe(0)
    expect(questionPanels(app)).toBe(0)
    expect(await accountsOf(app)).toHaveLength(1)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('removing the default Account ends the grant of a site that connected plainly, and leaves the other Account alone', async () => {
  const SITE = 'https://plain.example'
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING })
  try {
    const page = await openWallet(app, chrome, '/import')
    await page.waitForSelector('#import-words')
    await page.fill('#import-words', PHRASE_B)
    await page.fill('#import-name', 'Second')
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await card(page, 'Second').waitFor()
    // No choice is recorded for it: the grant alone says it is connected, and the oldest Account answers for it.
    expect(await grantCode(app, SITE, 'ETH_0_1', ['addresses'])).toEqual(['addresses'])

    await card(page, 'Main account').getByRole('button', { name: 'Remove...' }).click()
    await answerQuestion(app, 'Remove account (press twice)')
    await card(page, 'Main account').waitFor({ state: 'detached' })
    expect(await grantCode(app, SITE, 'ETH_0_1', [])).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('removing the last account leaves a keystore, so the next start makes no new account', async () => {
  const first = await launchShell({ env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE } })
  let home = ''
  try {
    home = profileDirOf(first.app) ?? ''
    expect(await waitFor(async () => (await outcomeOf(first.app))?.kind === 'created')).toBe(true)
    const page = await openWallet(first.app, first.chrome)
    await card(page, 'Main account').getByRole('button', { name: 'Remove...' }).click()
    const question = await waitQuestion(first.app)
    // Never written down, so it takes two presses.
    expect((await readQuestion(question)).buttons).toEqual(['Cancel', 'Remove account (press twice)'])
    await answerQuestion(first.app, 'Remove account (press twice)')
    await card(page, 'Main account').waitFor({ state: 'detached' })
    expect(await accountsOf(first.app)).toEqual([])
    expect(await page.locator('.empty').textContent()).toContain('No accounts yet')
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  expect(JSON.parse(readFileSync(join(home, 'wallet', 'keystore.json'), 'utf8'))).toEqual({ version: 1, accounts: [] })

  const second = await launchShell({ env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE }, reuseProfile: home })
  try {
    expect(await waitFor(async () => (await outcomeOf(second.app))?.kind === 'existing')).toBe(true)
    await delay(1_000)
    expect(await accountsOf(second.app)).toEqual([])
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('says how many saved accounts it cannot use, not the values that are no account, and says in the question that a record of the account by another version stays', async () => {
  const first = await launchShell({ env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE } })
  let home = ''
  try {
    home = profileDirOf(first.app) ?? ''
    expect(await waitFor(async () => (await outcomeOf(first.app))?.kind === 'created')).toBe(true)
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  const file = join(home, 'wallet', 'keystore.json')
  const stored = keystoreIn(home)
  const id = stored.accounts[0]?.id ?? ''
  const newer = { id, words: 36, sealed: 'AAAA', kdf: 'v2' }
  writeFileSync(file, JSON.stringify({ version: 1, accounts: [...stored.accounts, { id: 'future', label: 'Newer', words: 36, sealed: 'AAAA', kdf: 'v2' }, newer, null, 7, 'x'] }))

  const second = await launchShell({ env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE }, reuseProfile: home })
  try {
    const page = await openWallet(second.app, second.chrome)
    await page.waitForSelector('.acard')
    expect(await page.locator('.banner.info').allTextContents()).toEqual(['2 saved accounts are in a form this version of Orivon cannot use. They stay in the file as they are and are not listed here; a newer version may use them.'])
    const banner = await page.locator('.banner.info').boundingBox()
    const first = await page.locator('.acard').first().boundingBox()
    expect((first?.y ?? 0) - ((banner?.y ?? 0) + (banner?.height ?? 0))).toBeGreaterThanOrEqual(8)
    await card(page, 'Main account').getByRole('button', { name: 'Remove...' }).click()
    const question = await waitQuestion(second.app)
    const text = await readQuestion(question)
    expect(text.message).toContain('Sites connected to it are disconnected.')
    expect(text.message).toContain('another version of Orivon wrote and this one cannot read. It stays in the file, and can be removed with that version.')
    await answerQuestion(second.app, 'Remove account (press twice)')
    await card(page, 'Main account').waitFor({ state: 'detached' })
    const after = JSON.parse(readFileSync(file, 'utf8')) as { accounts: unknown[] }
    expect(after.accounts).toEqual([{ id: 'future', label: 'Newer', words: 36, sealed: 'AAAA', kdf: 'v2' }, newer, null, 7, 'x'])
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

const SET_ASIDE = 'Set the saved accounts aside and start again...'
const SET_ASIDE_PRESS = 'Set aside and start again (press twice)'

it('leaves a keystore of another version as it is, names the copy it kept, and moves it aside only after a double press', async () => {
  const first = await launchShell({ env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE } })
  let home = ''
  try {
    home = profileDirOf(first.app) ?? ''
    expect(await waitFor(async () => (await outcomeOf(first.app))?.kind === 'created')).toBe(true)
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  const file = join(home, 'wallet', 'keystore.json')
  const newer = JSON.stringify({ version: 2, accounts: [{ id: 'future', label: 'Newer', sealed: 'AAAA', kdf: 'v2' }] })
  writeFileSync(file, newer)
  const copies = (): string[] => readdirSync(join(home, 'wallet')).filter((name) => name.startsWith('keystore.json.unreadable-'))

  const second = await launchShell({ env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE }, reuseProfile: home })
  try {
    expect(await waitFor(async () => (await outcomeOf(second.app))?.kind === 'existing')).toBe(true)
    const page = await openWallet(second.app, second.chrome)
    const banner = page.locator('.view .banner.error')
    await banner.waitFor()
    // One copy was kept at the first look, and the file stands as the other version wrote it.
    expect(copies()).toHaveLength(1)
    expect(readFileSync(join(home, 'wallet', copies()[0] ?? ''), 'utf8')).toBe(newer)
    expect(readFileSync(file, 'utf8')).toBe(newer)
    const words = (await banner.locator('p').textContent()) ?? ''
    expect(words).toContain('is not one this version of Orivon can read')
    expect(words).toContain(`a copy was kept in the wallet folder of your profile as ${copies()[0] ?? ''}`)
    // Nothing can be made while it stands: the buttons that make an account are not on the page.
    expect(await page.getByRole('button', { name: 'Create account' }).count()).toBe(0)
    expect(await page.getByRole('link', { name: 'Import recovery phrase' }).count()).toBe(0)
    // The line that says "Create one" is not shown while nothing can be created.
    expect(await page.locator('.empty').count()).toBe(0)
    expect(await ask(page, { type: 'createStart' })).toMatchObject({ ok: false, reason: 'unreadable-file' })

    // Cancelling the question leaves everything where it was.
    await banner.getByRole('button', { name: SET_ASIDE }).click()
    const question = await waitQuestion(second.app)
    expect(await readQuestion(question)).toMatchObject({ title: 'Set the saved accounts aside and start again?', buttons: ['Cancel', SET_ASIDE_PRESS], warning: true })
    await answerQuestion(second.app, 'Cancel')
    await delay(600)
    expect(readFileSync(file, 'utf8')).toBe(newer)
    expect(await banner.count()).toBe(1)

    // The double press moves the file onto its copy: one file keeps the bytes, and the page makes accounts again.
    await banner.getByRole('button', { name: SET_ASIDE }).click()
    await answerQuestion(second.app, SET_ASIDE_PRESS)
    await banner.waitFor({ state: 'detached' })
    expect(existsSync(file)).toBe(false)
    expect(copies()).toHaveLength(1)
    expect(readFileSync(join(home, 'wallet', copies()[0] ?? ''), 'utf8')).toBe(newer)
    expect(await page.locator('.banner.info').allTextContents()).toEqual([`A file of saved accounts that this version of Orivon could not read is kept in the wallet folder of your profile as ${copies()[0] ?? ''}. A version that can read it can use it again.`])
    await page.getByRole('button', { name: 'Create account' }).click()
    await page.waitForSelector('.create .word-w')
    await page.fill('#create-name', 'Fresh')
    await page.getByRole('button', { name: 'I wrote it down' }).click()
    await card(page, 'Fresh').waitFor()
    expect(keystoreIn(await userDataOf(second.app)).accounts.map((account) => account.label)).toEqual(['Fresh'])
    expect(readFileSync(join(home, 'wallet', copies()[0] ?? ''), 'utf8')).toBe(newer)
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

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
    // The accounts of the wallet are not blocked by it: the page still makes one.
    expect(await page.getByRole('button', { name: 'Create account' }).count()).toBe(1)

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

/** The profile of a person whose builtins.json lists the built-in Account, with its private-windows answer as given. */
const seedAccountRow = (privateWindows: boolean) => (dir: string): void => { seedInstalled(dir, [], privateWindows ? ['builtin:orivon-mnemonic'] : [], accountSource()) }

it('in a private window shows only that the wallet is not available while its switch is off, and creates and imports nothing when it is on', async () => {
  const closed = await launchShell({ args: ['--orivon-private'], env: { ...FAKE_KEYRING, ORIVON_TEST_WALLET_MNEMONIC: TEST_PHRASE }, seedProfile: seedAccountRow(false) })
  try {
    const page = await openWallet(closed.app, closed.chrome)
    expect(await page.locator('.private-words').textContent()).toBe('The Orivon wallet is not available in a private window.')
    expect(await page.locator('.private-note .muted').textContent()).toContain('Allow in private windows')
    expect(await page.getByRole('button', { name: 'Create account' }).count()).toBe(0)
    expect(await page.getByRole('link', { name: 'Import recovery phrase' }).count()).toBe(0)
    expect(await page.locator('.acard').count()).toBe(0)
    expect(await ask(page, { type: 'createStart' })).toEqual({ ok: false, reason: 'private' })
    expect(await ask(page, { type: 'import', words: PHRASE_B })).toEqual({ ok: false, reason: 'private' })
    expect(await ask(page, { type: 'list' })).toEqual({ accounts: [] })
    expect(await ask(page, { type: 'send.context' })).toEqual({ ok: false, reason: 'private' })
    expect(await ask(page, { type: 'send.lookup', text: HARDHAT_0, asset: 'ETH' })).toEqual({ ok: false, reason: 'private' })

    await openWallet(closed.app, closed.chrome, '/import')
    expect(await page.locator('#import-words').count()).toBe(0)
    expect(await page.locator('.private-words').textContent()).toBe('The Orivon wallet is not available in a private window.')
  } finally {
    await closeElectron(closed.app)
  }

  const open = await launchShell({ args: ['--orivon-private'], env: { ...FAKE_KEYRING, ORIVON_TEST_WALLET_MNEMONIC: TEST_PHRASE }, seedProfile: seedAccountRow(true) })
  try {
    const page = await openWallet(open.app, open.chrome)
    expect(await page.locator('.view > .muted').textContent()).toBe('Accounts are created, shown and removed in a normal window.')
    expect(await page.getByRole('button', { name: 'Create account' }).count()).toBe(0)
    expect(await ask(page, { type: 'createStart' })).toEqual({ ok: false, reason: 'private' })
    expect(await ask(page, { type: 'reveal', id: 'a1' })).toEqual({ ok: false, reason: 'private' })
    expect(await ask(page, { type: 'remove', id: 'a1' })).toEqual({ ok: false, reason: 'private' })
    expect(await ask(page, { type: 'send.context' })).toEqual({ ok: false, reason: 'private' })
    expect(await ask(page, { type: 'send.lookup', text: HARDHAT_0, asset: 'ETH' })).toEqual({ ok: false, reason: 'private' })
    await openWallet(open.app, open.chrome, '/import')
    expect(await page.locator('#import-words').count()).toBe(0)
    expect(await page.locator('.private-words').count()).toBe(0)
    expect(await page.locator('.view > .muted').textContent()).toBe('Accounts are created, shown and removed in a normal window.')
    expect(existsSync(join(await userDataOf(open.app), 'wallet'))).toBe(false)
  } finally {
    await closeElectron(open.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('keeps every word of a phrase out of the log and the report, whether an import is refused or accepted and a show or a copy fails', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING })
  try {
    const page = await openWallet(app, chrome, '/import')
    await page.waitForSelector('#import-words')
    await page.fill('#import-words', BAD_PHRASE)
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.form-error')?.textContent === 'Not a valid recovery phrase')
    await page.fill('#import-words', PHRASE_B)
    await page.fill('#import-name', 'Kept')
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await card(page, 'Kept').waitFor()

    const id = (await accountsOf(app)).find((account) => account.label === 'Kept')?.id ?? ''
    const failedShow = ask(page, { type: 'reveal', id })
    await answerQuestion(app, 'Cancel')
    expect(await failedShow).toEqual({ ok: false, reason: 'cancelled' })
    expect(await ask(page, { type: 'copy', id })).toEqual({ ok: false, reason: 'no-reveal' })
    expect(await ask(page, { type: 'reveal', id: 'nope' })).toEqual({ ok: false, reason: 'unknown-account' })

    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
    const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
    await report.waitForSelector('#report-what')
    await report.fill('#report-what', 'A problem with an account')
    expect(await waitFor(async () => (await report.locator('#report-preview').textContent() ?? '').includes('A problem with an account'))).toBe(true)
    const text = `${await report.locator('#report-preview').textContent() ?? ''}\n${mainOutput(app)}`
    for (const word of DISTINCT) expect(text, word).not.toMatch(new RegExp(`\\b${word}\\b`))
    expect(text).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

/** What points the browser's Ethereum at a chain served here, as the specs of the payments do. */
const ethereumAt = (url: string): Record<string, string> => ({ ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: url })

it('answers the send form from main: the assets, the lines it pays from, a typed address held under an id and a name nothing serves, and the report counts them without the words', async () => {
  const rpc = await startEthRpcFixture()
  const { app, chrome } = await launchShell({ env: { ...FAKE_KEYRING, ...ethereumAt(rpc.url) } })
  try {
    const page = await openWallet(app, chrome)
    const context = await ask(page, { type: 'send.context' })
    expect((context['assets'] as Array<{ id: string }>).map((asset) => asset.id)).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'BTC'])
    expect(context['isPrivate']).toBe(false)
    const from = context['from'] as Record<string, { label: string, address: string }>
    expect(from['ETH_0_1']).toEqual({ label: 'Main account', address: HARDHAT_0 })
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
