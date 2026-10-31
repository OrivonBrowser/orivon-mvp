// The wallet's three types in orivon://integrations: Accounts (the built-in ones with the kind of keys they hold and a button
// to manage them in the wallet, an installed one with where it came from and none), Crypto (the one that answers a coin's
// rules reads Default, a rival installed beside it reads Idle with Make default, and the way back to the built-in) and Address
// lists (the path of each, the default, a switch). A choice of default is kept across a relaunch, Manage in Wallet opens the
// account in orivon://wallet, and a private window that was not told to run the built-in Account says so in its place.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integrations-wallet-types.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { accountSource } from '../../src/main/wallet/builtins.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { openIntegrations, seedInstalled } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seedRivals } from '../support/wallet-types-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const FAKE_KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const MAIN = 'Main account (this computer)'
const SAVED = 'Saved passwords (this computer)'

const row = (page: Page, name: string) => page.locator('.irow', { hasText: name })
const group = (page: Page, heading: string) => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })
/** The button that makes a row the default: its accessible name is the sentence, not the words on it. */
const makeDefault = (page: Page, name: string) => row(page, name).getByRole('button', { name: `Make ${name} the default` })
const names = async (page: Page): Promise<string[]> => await page.locator('.irow .row-name').allTextContents()
const goTo = async (page: Page, label: string): Promise<void> => {
  await page.locator('.side-item', { hasText: label }).click()
  await page.waitForSelector(`.type-title:text-is("${label}")`)
}
const walletWindow = (app: ElectronApplication): Page | undefined => app.windows().find((window) => window.url().startsWith('orivon://wallet') && !window.isClosed())

it('lists the Accounts with the kind of keys they hold, where they come from, and a way into the wallet for the ones it holds', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING, seedProfile: seedRivals })
  try {
    const page = await openIntegrations(app, chrome, '/type/account')
    expect(await page.locator('.type-title').textContent()).toBe('Accounts')
    expect(await page.locator('.type-blurb').textContent()).toBe('Accounts hold your keys and sign what you confirm.')
    expect(await page.locator('.side-item[aria-current="page"] .side-label').textContent()).toBe('Accounts')
    expect(await page.locator('.side-item', { hasText: 'Accounts' }).locator('.side-count').textContent()).toBe('3')

    expect(await names(page)).toEqual(expect.arrayContaining([MAIN, SAVED, 'Ledger Nano']))
    expect(await row(page, MAIN).locator('.row-origin').textContent()).toBe('Recovery phrase on this computer · Built in')
    expect(await row(page, SAVED).locator('.row-origin').textContent()).toBe('Saved passwords · Built in')
    expect(await row(page, 'Ledger Nano').locator('.row-origin').textContent()).toBe('Hardware device · site.example')
    expect(await row(page, MAIN).locator('.row-health').count()).toBe(1)
    expect(await row(page, MAIN).locator('.dot').first().getAttribute('class')).toMatch(/\b(ok|warn|idle)\b/)

    // The wallet holds the built-in Accounts; an installed one is managed on its own page.
    expect(await row(page, MAIN).getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(1)
    expect(await row(page, SAVED).getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(1)
    expect(await row(page, 'Ledger Nano').getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(0)
    expect(await row(page, 'Ledger Nano').locator('.switch input').count()).toBe(1)
    expect(await page.getByRole('button', { name: /^Remove/ }).count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('opens the wallet at the account when Manage in Wallet is pressed', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING })
  try {
    const page = await openIntegrations(app, chrome, '/type/account')
    await row(page, MAIN).getByRole('button', { name: 'Manage in Wallet' }).click()
    expect(await waitFor(() => walletWindow(app) !== undefined)).toBe(true)
    const wallet = walletWindow(app) as Page
    await wallet.waitForSelector('.acard')
    expect(wallet.url()).toBe('orivon://wallet/accounts')
    expect(await wallet.locator('.acard .acard-name').allTextContents()).toContain('Main account')

    // The wallet is the tab in front now, so the button is pressed where it stands.
    await row(page, SAVED).getByRole('button', { name: 'Manage in Wallet' }).dispatchEvent('click')
    expect(await waitFor(() => walletWindow(app)?.url() === 'orivon://wallet/accounts/saved-passwords')).toBe(true)
    const vault = walletWindow(app) as Page
    await vault.waitForSelector('.acard')
    expect(await vault.locator('.acard .acard-name').allTextContents()).toEqual([SAVED])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('reads Default for the Crypto that answers, Idle with Make default for a rival, and goes back to the built-in', async () => {
  const { app, chrome } = await launchShell({ env: FAKE_KEYRING, seedProfile: seedRivals })
  try {
    const page = await openIntegrations(app, chrome, '/type/crypto')
    expect(await page.locator('.type-title').textContent()).toBe('Crypto')
    expect(await page.locator('.type-blurb').textContent()).toBe("One integration answers each coin's rules. The others stay idle.")
    const bitcoin = group(page, 'BTC_0_1')
    expect(await bitcoin.locator('h3.group-head').textContent()).toBe('Bitcoin · BTC_0_1')
    expect(await bitcoin.locator('.irow .row-name').allTextContents()).toEqual(['Orivon Bitcoin', 'Other Bitcoin'])
    expect(await row(page, 'Orivon Bitcoin').locator('.row-origin').textContent()).toBe('Built in')
    expect(await row(page, 'Orivon Bitcoin').locator('.default-badge').textContent()).toBe('Default')
    expect(await row(page, 'Orivon Bitcoin').locator('.row-idle').count()).toBe(0)
    expect(await row(page, 'Other Bitcoin').locator('.row-idle').textContent()).toBe('Idle')
    expect(await makeDefault(page, 'Other Bitcoin').count()).toBe(1)
    expect(await row(page, 'Other Bitcoin').locator('.default-badge').count()).toBe(0)
    expect(await bitcoin.locator('.back-to').count()).toBe(0)
    for (const code of ['ETH_0_1', 'NOSTR_0_1']) expect(await group(page, code).locator('.default-badge').count()).toBe(1)

    await makeDefault(page, 'Other Bitcoin').click()
    expect(await waitFor(async () => (await row(page, 'Other Bitcoin').locator('.default-badge').count()) === 1)).toBe(true)
    expect(await row(page, 'Orivon Bitcoin').locator('.row-idle').textContent()).toBe('Idle')
    expect(await makeDefault(page, 'Orivon Bitcoin').count()).toBe(1)

    // The way back is two presses, and the built-in answers again.
    await bitcoin.locator('.back-to').click()
    await bitcoin.locator('.back-to.armed').click()
    expect(await waitFor(async () => (await row(page, 'Orivon Bitcoin').locator('.default-badge').count()) === 1)).toBe(true)
    expect(await row(page, 'Other Bitcoin').locator('.row-idle').textContent()).toBe('Idle')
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
    expect(await ethereum.locator('h3.group-head').textContent()).toBe('Ethereum account · ETH_0_1')
    expect(await ethereum.locator('.irow .row-name').allTextContents()).toEqual(['Ethereum (MetaMask path)', 'Ledger Live path', 'Legacy path'])
    expect(await ethereum.locator('.irow .row-origin').allTextContents()).toEqual(["m/44'/60'/0'/0/i · Built in", "m/44'/60'/i'/0/0 · Built in", "m/44'/60'/0'/i · Built in"])
    expect(await row(page, 'Ethereum (MetaMask path)').locator('.default-badge').textContent()).toBe('Default')
    expect(await makeDefault(page, 'Ledger Live path').count()).toBe(1)
    expect(await ethereum.locator('.irow .switch input').count()).toBe(3)
    expect(await ethereum.locator('.drag-grip').count()).toBe(0)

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

/** The profile of a person whose builtins.json lists the built-in Account, with its private-windows answer as given. */
const seedAccountRow = (privateWindows: boolean) => (dir: string): void => { seedInstalled(dir, [], privateWindows ? ['builtin:orivon-mnemonic'] : [], accountSource()) }

it('says in a private window that the built-in Account is not available there and how to change that, and lists it when it was allowed', async () => {
  const closed = await launchShell({ args: ['--orivon-private'], env: FAKE_KEYRING, seedProfile: seedAccountRow(false) })
  try {
    const page = await openIntegrations(closed.app, closed.chrome, '/type/account')
    expect(await page.locator('.banner.info').textContent()).toBe('Integrations are added, removed and allowed in a normal window.')
    expect(await page.locator('.irow').count()).toBe(1)
    const unavailable = page.locator('.irow.unavailable')
    expect(await unavailable.locator('.row-name').textContent()).toBe(MAIN)
    expect(await unavailable.locator('.row-origin').textContent()).toBe('Recovery phrase on this computer · Built in')
    expect(await unavailable.locator('.row-health').textContent()).toBe('Not available in a private window')
    expect(await page.locator('.unavailable-how').textContent()).toContain('turn on Allow in private windows')
    expect(await page.getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(0)
    expect(await page.locator('.switch').count()).toBe(0)
    // The Cryptos and the lists are built in, so they run there.
    await goTo(page, 'Crypto')
    expect(await names(page)).toEqual(expect.arrayContaining(['Orivon Ethereum', 'Orivon Bitcoin', 'Orivon Nostr']))
    await goTo(page, 'Address lists')
    expect(await names(page)).toEqual(expect.arrayContaining(['Ethereum (MetaMask path)']))
    expect(mainOutput(closed.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(closed.app)
  }

  const open = await launchShell({ args: ['--orivon-private'], env: FAKE_KEYRING, seedProfile: seedAccountRow(true) })
  try {
    const page = await openIntegrations(open.app, open.chrome, '/type/account')
    expect(await page.locator('.irow.unavailable').count()).toBe(0)
    expect(await page.locator('.unavailable-how').count()).toBe(0)
    expect(await row(page, MAIN).locator('.row-origin').textContent()).toBe('Recovery phrase on this computer · Built in')
    expect(await row(page, MAIN).getByRole('button', { name: 'Manage in Wallet' }).count()).toBe(1)
    expect(mainOutput(open.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(open.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
