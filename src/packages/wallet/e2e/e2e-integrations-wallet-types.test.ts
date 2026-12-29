// The wallet's three types in orivon://settings/integrations: Accounts (the saved-passwords vault, the one built in, with the kind of keys it holds and a button
// to manage it in the wallet; the wallet package's Account and an installed one with the kind of keys and where they came from, and none), Crypto (the one that answers a coin's
// rules reads Default, a rival installed beside it reads Idle with Make default, and the wallet's own row is made the default again; nothing is built in to go back to) and Address
// lists (the path of each and the wallet's site they were added from, the default, a switch). A choice of default is kept across a relaunch, Manage in Wallet opens the
// vault in orivon://wallet, and a private window that was not told to run the vault says so in its place.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-integrations-wallet-types.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { backLink, indexCount, openFromIndex, openIntegrations, openPlace } from '../../../../test/support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ACCOUNT_NAME, WALLET_ADDRESS } from '../integration/declaration.js'
import { answerQuestion } from '../../../../test/support/question-support.js'
import { launchWithRivals, seedRivals, seedVaultRow } from '../../../../test/support/wallet-types-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const FAKE_KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
/** The wallet package's Account, an installed row of the site the build adds it from. */
const MAIN = ACCOUNT_NAME
const MAIN_WORDS = `Keys on this computer · ${WALLET_ADDRESS}`
const SAVED = 'Saved passwords (this computer)'

const row = (page: Page, name: string) => page.locator('.irow', { hasText: name })
/** The group of one code: the heading ends in the code, so that ETH_0_1 is not also the group of ETH_0_1_PLAN. */
const group = (page: Page, heading: string) => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: new RegExp(`(?:^|\\s)${heading}\\s*$`) }) })
/** The button that makes a row the default: its accessible name is the sentence, not the words on it. */
const makeDefault = (page: Page, name: string) => row(page, name).getByRole('button', { name: `Make ${name} the default` })
const names = async (page: Page): Promise<string[]> => await page.locator('.irow .row-name').allTextContents()
const goTo = async (page: Page, label: string): Promise<void> => {
  await openPlace(page, label)
  await page.waitForSelector(`.type-title:text-is("${label}")`)
}
const walletWindow = (app: ElectronApplication): Page | undefined => app.windows().find((window) => window.url().startsWith('orivon://wallet') && !window.isClosed())

it('lists the Accounts with the kind of keys they hold, where they come from, and a way into the wallet for the ones it holds', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING, seedProfile: seedRivals })
  try {
    const page = await openIntegrations(app, chrome, '/type/account')
    expect(await page.locator('.type-title').textContent()).toBe('Accounts')
    expect(await page.locator('.type-blurb').textContent()).toBe('Accounts hold your keys and sign what you confirm.')
    expect(await backLink(page).isVisible()).toBe(true)
    expect(await indexCount(page, 'Accounts')).toBe('3')
    await openFromIndex(page, 'Accounts')

    expect(await names(page)).toEqual(expect.arrayContaining([MAIN, SAVED, 'Ledger Nano']))
    expect(await row(page, MAIN).locator('.row-origin').textContent()).toBe(MAIN_WORDS)
    expect(await row(page, SAVED).locator('.row-origin').textContent()).toBe('Saved passwords · Built in')
    expect(await row(page, 'Ledger Nano').locator('.row-origin').textContent()).toBe('Hardware device · site.example')
    expect(await row(page, SAVED).locator('.row-health').count()).toBe(1)
    expect(await row(page, SAVED).locator('.dot').first().getAttribute('class')).toMatch(/\b(ok|warn|idle)\b/)

    // The wallet holds the vault, the one built-in Account; an installed one, the wallet package's included, is managed on its own page.
    expect(await row(page, MAIN).getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(0)
    expect(await row(page, MAIN).locator('.switch input').count()).toBe(1)
    expect(await row(page, SAVED).getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(1)
    expect(await row(page, 'Ledger Nano').getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(0)
    expect(await row(page, 'Ledger Nano').locator('.switch input').count()).toBe(1)
    expect(await page.getByRole('button', { name: /^Remove/ }).count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('opens the wallet at the vault when Manage in Wallet is pressed', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING })
  try {
    const page = await openIntegrations(app, chrome, '/type/account')
    expect(await row(page, MAIN).getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(0)
    await row(page, SAVED).getByRole('button', { name: 'Manage in Wallet' }).click()
    expect(await waitFor(() => walletWindow(app)?.url() === 'orivon://wallet/accounts/saved-passwords')).toBe(true)
    const vault = walletWindow(app) as Page
    await vault.waitForSelector('.acard')
    expect(await vault.locator('.acard .acard-name').allTextContents()).toEqual([SAVED])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('reads Default for the Crypto that answers, Idle with Make default for a rival, and offers the way back to the Crypto the browser ships', async () => {
  const { app, chrome } = await launchWithRivals({ env: FAKE_KEYRING })
  try {
    const page = await openIntegrations(app, chrome, '/type/crypto')
    expect(await page.locator('.type-title').textContent()).toBe('Crypto')
    expect(await page.locator('.type-blurb').textContent()).toBe("One integration answers each coin's rules. The others stay idle.")
    const nostr = group(page, 'NOSTR_0_1')
    expect(await nostr.locator('h3.group-head').textContent()).toContain('NOSTR_0_1')
    expect(await nostr.locator('.irow .row-name').allTextContents()).toEqual(['Orivon Nostr', 'Other Nostr'])
    expect(await row(page, 'Orivon Nostr').locator('.row-origin').textContent()).toBe(WALLET_ADDRESS)
    expect(await row(page, 'Orivon Nostr').locator('.default-badge').textContent()).toBe('Default')
    expect(await row(page, 'Orivon Nostr').locator('.row-idle').count()).toBe(0)
    expect(await row(page, 'Other Nostr').locator('.row-idle').textContent()).toBe('Idle')
    expect(await makeDefault(page, 'Other Nostr').count()).toBe(1)
    expect(await row(page, 'Other Nostr').locator('.default-badge').count()).toBe(0)
    expect(await nostr.locator('.back-to').count()).toBe(0)
    for (const code of ['ETH_0_1', 'BTC_0_1']) expect(await group(page, code).locator('.default-badge').count()).toBe(1)

    // A Crypto decides what is signed, so making an installed one the default asks first, and nothing changes until Replace is pressed.
    await makeDefault(page, 'Other Nostr').click()
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await row(page, 'Other Nostr').locator('.default-badge').count()) === 1)).toBe(true)
    expect(await row(page, 'Orivon Nostr').locator('.row-idle').textContent()).toBe('Idle')
    expect(await makeDefault(page, 'Orivon Nostr').count()).toBe(1)

    // The wallet's own rules are a row of a package the browser ships: with a rival active the group offers the way back to them, pressed twice, which then asks as Make default does, and nothing changes until Replace is pressed.
    expect(await nostr.locator('.back-to').textContent()).toBe('Back to built-in')
    await nostr.locator('.back-to').click()
    await nostr.locator('.back-to.armed').click()
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await row(page, 'Orivon Nostr').locator('.default-badge').count()) === 1)).toBe(true)
    expect(await nostr.locator('.back-to').count()).toBe(0)
    expect(await row(page, 'Other Nostr').locator('.row-idle').textContent()).toBe('Idle')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('lists the Address lists by their paths, and the list made the default is the default after a relaunch', async () => {
  const first = await launchShell({ env: FAKE_KEYRING })
  let profile = ''
  try {
    const page = await openIntegrations(first.app, first.chrome, '/type/address-list')
    expect(await page.locator('.type-title').textContent()).toBe('Address lists')
    expect(await page.locator('.type-blurb').textContent()).toBe('Which addresses sites see for each coin.')
    const ethereum = group(page, 'ETH_0_1')
    expect(await ethereum.locator('h3.group-head').textContent()).toBe('Ethereum · ETH_0_1')
    expect(await ethereum.locator('.irow .row-name').allTextContents()).toEqual(['Ethereum (MetaMask path)', 'Ledger Live path', 'Legacy path'])
    expect(await ethereum.locator('.irow .row-origin').allTextContents()).toEqual(["m/44'/60'/0'/0/i · wallet.orivon.eth", "m/44'/60'/i'/0/0 · wallet.orivon.eth", "m/44'/60'/0'/i · wallet.orivon.eth"])
    expect(await row(page, 'Ethereum (MetaMask path)').locator('.default-badge').textContent()).toBe('Default')
    expect(await makeDefault(page, 'Ledger Live path').count()).toBe(1)
    expect(await ethereum.locator('.irow .switch input').count()).toBe(3)
    expect(await ethereum.locator('.drag-grip').count()).toBe(0)

    // The lists of the networks that hold no value are added switched off, and the rest on; Nostr has its one.
    const bitcoin = group(page, 'BTC_0_1')
    expect(await bitcoin.locator('.irow .row-name').allTextContents()).toEqual([
      'Bitcoin Native SegWit (bc1q)', 'Bitcoin Taproot (bc1p)', 'Bitcoin Testnet Native SegWit (tb1q)', 'Bitcoin Testnet Taproot (tb1p)', 'Bitcoin Regtest Native SegWit (bcrt1q)', 'Bitcoin Regtest Taproot (bcrt1p)'
    ])
    expect(await bitcoin.locator('.irow .switch input').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).checked))).toEqual([true, true, false, false, false, false])
    expect(await row(page, 'Bitcoin Native SegWit (bc1q)').locator('.default-badge').textContent()).toBe('Default')
    expect(await group(page, 'NOSTR_0_1').locator('.irow .row-name').allTextContents()).toEqual(['Nostr (NIP-06)'])

    await makeDefault(page, 'Ledger Live path').click()
    expect(await waitFor(async () => (await row(page, 'Ledger Live path').locator('.default-badge').count()) === 1)).toBe(true)
    expect(await makeDefault(page, 'Ethereum (MetaMask path)').count()).toBe(1)
    profile = profileDirOf(first.app) ?? ''
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  const second = await launchShell({ env: FAKE_KEYRING, reuseProfile: profile })
  try {
    const page = await openIntegrations(second.app, second.chrome, '/type/address-list')
    expect(await row(page, 'Ledger Live path').locator('.default-badge').textContent()).toBe('Default')
    expect(await row(page, 'Ethereum (MetaMask path)').locator('.default-badge').count()).toBe(0)
    expect(mainOutput(second.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('says in a private window that the vault is not available there and how to change that, and lists it when it was allowed', async () => {
  const closed = await launchShell({ args: ['--orivon-private'], env: FAKE_KEYRING, seedProfile: seedVaultRow(false) })
  try {
    const page = await openIntegrations(closed.app, closed.chrome, '/type/account')
    expect(await page.locator('.banner.info').textContent()).toBe('Integrations are added, removed and allowed in a normal window.')
    expect(await page.locator('.irow').count()).toBe(1)
    const unavailable = page.locator('.irow.unavailable')
    expect(await unavailable.locator('.row-name').textContent()).toBe(SAVED)
    expect(await unavailable.locator('.row-origin').textContent()).toBe('Saved passwords · Built in')
    expect(await unavailable.locator('.row-health').textContent()).toBe('Not available in a private window')
    expect(await page.locator('.unavailable-how').textContent()).toContain('turn on Allow in private windows')
    expect(await page.getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(0)
    expect(await page.locator('.switch').count()).toBe(0)
    // The Crypto the saved passwords come with is built in and runs there; the wallet package's own and the lists were added by an earlier start and start off in private windows, as any added integration does, so none of them is there until the person allows it.
    await goTo(page, 'Crypto')
    expect(await names(page)).toEqual(['Orivon passwords'])
    await goTo(page, 'Address lists')
    expect(await names(page)).toEqual([])
    expect(mainOutput(closed.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(closed.app)
  }

  const open = await launchShell({ args: ['--orivon-private'], env: FAKE_KEYRING, seedProfile: seedVaultRow(true) })
  try {
    const page = await openIntegrations(open.app, open.chrome, '/type/account')
    expect(await page.locator('.irow.unavailable').count()).toBe(0)
    expect(await page.locator('.unavailable-how').count()).toBe(0)
    expect(await row(page, SAVED).locator('.row-origin').textContent()).toBe('Saved passwords · Built in')
    expect(await row(page, SAVED).getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(1)
    expect(mainOutput(open.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(open.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
