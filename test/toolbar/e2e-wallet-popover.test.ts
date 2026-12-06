// The wallet popover under the toolbar's Wallet button, in the running shell: the account's three addresses, what each chain
// holds and who vouched for it, a copy that puts main's own address on the clipboard, a Send button that opens the wallet
// page's Send view, the Ethereum node row that leads to Settings, a profile with no account, which is led to the wallet package's setup, a private window that shows one sentence and reads nothing, and the page of
// payments in progress, sized to its content and scrollable past the window. The Ethereum chain is a JSON-RPC fixture, which a light client could never prove, so its answer is never marked verified; the
// Bitcoin chain is an Esplora fixture on loopback. The Account holds the published BIP-39 test phrase, except in the test that keeps an Account made in the run, which has not been backed up.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/toolbar/e2e-wallet-popover.test.ts
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { PRIVATE_ALLOWED, PRIVATE_HINT, PRIVATE_NOTICE } from '../../src/main/wallet/wallet-popover-view.js'
import { pressKey } from '../support/e2e-helpers.js'
import { startEsploraNames } from '../support/esplora-fixture.js'
import type { EsploraFixture, EsploraNames } from '../support/esplora-fixture.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { answer, begin, paymentsEnv, payingTab, view } from '../integrations/payments-support.js'
import { waitConfirm } from '../support/confirm-support.js'
import { waitForPageAt } from '../integrations/panel-support.js'
import { accountsOf as walletAccountsOf, closeSetup, launchWallet, pressSetup, restartWithSecrets, startWalletSetup } from '../integrations/wallet-package-support.js'
import { launchPrivateWithWallet } from '../support/wallet-types-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { spareBelowContent } from '../support/popover-fit.js'
import { popupSized } from '../support/qa-visual.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'

const ETH_ADDRESS_0 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const BTC_ADDRESS_0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const FAKE_KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const MAX_ADDRESSES = 20

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const popoverOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/renderer/wallet-popover/index.html') && !w.isClosed())

/**
 * Waits until the browser has a provider for each coin the popover lists. The wallet package's first start adds them some seconds in, once its Account and its Address lists have answered, and a
 * popover opened before then is built from what the wallet knew at that moment and draws no row for a coin that had no provider yet.
 */
async function waitForWalletProviders (app: ElectronApplication): Promise<void> {
  const ready = await waitFor(async () => await app.evaluate(() => {
    const routing = (globalThis as unknown as { __orivonDevIntegrations?: { routing?: { answering: (code: string) => string[] } } }).__orivonDevIntegrations?.routing
    return ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'].every((code) => (routing?.answering(code) ?? []).length > 0)
  }), 90_000)
  expect(ready, 'the browser has a provider for each coin of the popover').toBe(true)
}

async function openPopover (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.locator('#identity').click()
  expect(await waitFor(() => popoverOf(app) !== undefined)).toBe(true)
  return popoverOf(app) as Page
}

/** `esplora` is the fixture that answers for the Bitcoin node's servers, which `names` maps a launch to. */
interface Fixtures { readonly rpc: RunningEthRpcFixture, readonly esplora: EsploraFixture, readonly names: EsploraNames }

async function withFixtures<T> (run: (fixtures: Fixtures) => Promise<T>): Promise<T> {
  const rpc = await startEthRpcFixture()
  const names = await startEsploraNames()
  try {
    return await run({ rpc, esplora: names.first, names })
  } finally {
    await names.close()
    await rpc.close()
  }
}

const chainEnv = ({ rpc, names }: Fixtures): Record<string, string> => ({
  ORIVON_TEST_WALLET_MNEMONIC: PHRASE,
  ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
  ORIVON_TEST_ETH_RPC: rpc.url,
  ...names.env
})

const balanceOf = (popover: Page, chain: string) => popover.locator(`.row[data-chain="${chain}"] .balance`)

it('shows the account\'s three addresses with what each chain holds, marks no fixture answer verified, and copies main\'s own address', async () => {
  await withFixtures(async (fixtures) => {
    const { app, chrome } = await launchShell({ env: chainEnv(fixtures) })
    try {
      await waitForWalletProviders(app)
      const popover = await openPopover(app, chrome)
      await popover.locator('.row[data-chain="nostr"]').waitFor()
      expect(await popover.locator('h1').textContent()).toBe('Main account')
      expect(await popover.locator('.row').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['chain']))).toEqual(['ethereum', 'bitcoin', 'nostr'])
      expect(await popover.locator('.row[data-chain="ethereum"] .address').textContent()).toBe('0x9858..da94')
      expect(await popover.locator('.row[data-chain="ethereum"] .address').getAttribute('title')).toBe(ETH_ADDRESS_0)
      expect(await popover.locator('.row[data-chain="bitcoin"] .address').textContent()).toBe('bc1qcr..6fyu')
      expect((await popover.locator('.row[data-chain="nostr"] .address').textContent())?.startsWith('npub1')).toBe(true)
      expect(await balanceOf(popover, 'nostr').count()).toBe(0)

      const ether = balanceOf(popover, 'ethereum')
      await ether.and(popover.locator('[data-state="ready"]')).waitFor({ timeout: 30_000 })
      // The fixture chain answers 1 ETH for every address, and the popover adds up the 20 main addresses.
      expect(await ether.locator('.amount').textContent()).toBe('20 ETH')
      const badge = ether.locator('.badge')
      expect(await badge.getAttribute('data-kind')).toBe('node')
      expect((await badge.textContent())?.toLowerCase()).not.toContain('verified')
      expect(await popover.locator('.badge[data-kind="verified"]').count()).toBe(0)

      const coin = balanceOf(popover, 'bitcoin')
      await coin.and(popover.locator('[data-state="ready"]')).waitFor({ timeout: 30_000 })
      expect(await coin.locator('.amount').textContent()).toBe('0 BTC')
      // The node is rated by the Web3 Score as any installed node is, so until it judges it the badge says so.
      expect(await coin.locator('.badge').textContent()).toBe('mempool.space, not rated')

      expect(await popover.locator('.event, .events').count()).toBe(0)
      expect(await popover.locator('.empty').textContent()).toBe('Nothing signed yet.')
      // An Account held in memory for this run is listed as backed up, so it never draws the nudge to back up (the next test draws it for a kept Account).
      expect(await popover.locator('.backup').count()).toBe(0)
      expect(await popover.locator('.head [data-key="send"]').textContent()).toBe('Send')
      expect(await popover.locator('.head [data-key="open-wallet"]').textContent()).toBe('Open wallet')
      expect(await popover.locator('.networks').count()).toBe(0)

      await app.evaluate(({ clipboard }) => { clipboard.writeText('before') })
      await popover.locator('[data-key="copy-ethereum"]').click()
      expect(await waitFor(async () => await app.evaluate(({ clipboard }) => clipboard.readText()) === ETH_ADDRESS_0)).toBe(true)
      expect(await popover.locator('[data-key="copy-ethereum"]').textContent()).toBe('Copied')
      await popover.locator('[data-key="copy-bitcoin"]').click()
      expect(await waitFor(async () => await app.evaluate(({ clipboard }) => clipboard.readText()) === BTC_ADDRESS_0)).toBe(true)

      // The burst is the main addresses only, at most one request each: nothing else of the person's reaches the explorer.
      const asked = fixtures.esplora.requests.filter((request) => request.url.startsWith('/address/'))
      expect(asked.length).toBeGreaterThan(0)
      expect(asked.length).toBeLessThanOrEqual(MAX_ADDRESSES)
      expect(asked[0]?.url).toBe(`/address/${BTC_ADDRESS_0}/utxo`)
      expect(fixtures.esplora.requests.filter((request) => !request.url.startsWith('/address/'))).toEqual([])

      await pressKey(app, '/wallet-popover/', 'Escape')
      expect(await waitFor(() => popoverOf(app) === undefined)).toBe(true)
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS)

/**
 * A profile whose wallet package keeps one account made in the run, which has not been backed up. The package adds its Crypto and Address list rows at a start where its Account answers, and the first
 * start of a profile has no `secrets` grant to seal a phrase with, so the account is made in one launch (the host is given `secrets` and restarted, as its install will) and the next start adds the rows.
 */
async function profileKeepingAnAccount (env: Record<string, string>): Promise<string> {
  const first = await launchShell({ env })
  const dir = profileDirOf(first.app) as string
  try {
    await restartWithSecrets(first.app)
    expect(await waitFor(async () => (await walletAccountsOf(first.app)).some((account) => !account.backedUp), 30_000), 'the wallet package kept an account that is not backed up').toBe(true)
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  return dir
}

it('offers to back up a kept Account that holds coins and has not been backed up', async () => {
  await withFixtures(async (fixtures) => {
    // No phrase is handed to the launch and a keyring can seal, so the account the wallet package keeps is its own, made in the run.
    const env = { ...chainEnv(fixtures), ORIVON_TEST_WALLET_MNEMONIC: '', ...FAKE_KEYRING }
    const reuseProfile = await profileKeepingAnAccount(env)
    const { app, chrome } = await launchShell({ env, reuseProfile })
    try {
      await waitForWalletProviders(app)
      const popover = await openPopover(app, chrome)
      await popover.locator('.row[data-chain="nostr"]').waitFor()
      await balanceOf(popover, 'ethereum').and(popover.locator('[data-state="ready"]')).waitFor({ timeout: 30_000 })
      // The account holds coins and has not been backed up.
      await popover.locator('.backup').waitFor({ timeout: 30_000 })
      expect(await popover.locator('.backup').textContent()).toContain('Back up your account')
      expect(await popover.locator('[data-key="back-up"]').textContent()).toBe('Back up')
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS * 2)

it('closes the popover on a second press of the button, and does not read again within the half minute', async () => {
  await withFixtures(async (fixtures) => {
    const { app, chrome } = await launchShell({ env: chainEnv(fixtures) })
    try {
      await waitForWalletProviders(app)
      const first = await openPopover(app, chrome)
      await balanceOf(first, 'bitcoin').and(first.locator('[data-state="ready"]')).waitFor({ timeout: 30_000 })
      const read = fixtures.esplora.requests.length
      await chrome.locator('#identity').click()
      expect(await waitFor(() => popoverOf(app) === undefined)).toBe(true)
      // Past the debounce that reads a toggle just after a blur close as that close's echo.
      await delay(450)
      const second = await openPopover(app, chrome)
      await balanceOf(second, 'bitcoin').and(second.locator('[data-state="ready"]')).waitFor({ timeout: 30_000 })
      expect(fixtures.esplora.requests.length).toBe(read)
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS)

/** Notes the address of every main-frame load any page of the browser starts from here on, a tab that does not exist yet included. */
async function recordLoadStarts (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, webContents }) => {
    const seen: string[] = []
    ;(globalThis as unknown as { __loadStarts: string[] }).__loadStarts = seen
    const watch = (contents: Electron.WebContents): void => {
      contents.on('did-start-navigation', (details) => { if (details.isMainFrame && !details.isSameDocument) seen.push(details.url) })
    }
    for (const contents of webContents.getAllWebContents()) watch(contents)
    electronApp.on('web-contents-created', (_event, contents) => { watch(contents) })
  })
}

const loadStarts = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(() => [...((globalThis as unknown as { __loadStarts?: string[] }).__loadStarts ?? [])])

it('opens the wallet page at orivon://wallet/send in a tab of its own when Send is pressed, shows the Send view\'s To field there, and closes the popover', async () => {
  await withFixtures(async (fixtures) => {
    const { app, chrome } = await launchShell({ env: chainEnv(fixtures) })
    try {
      await waitForWalletProviders(app)
      const popover = await openPopover(app, chrome)
      await popover.locator('.row[data-chain="nostr"]').waitFor()
      await recordLoadStarts(app)
      const walletPages = (): Page[] => app.windows().filter((window) => window.url().startsWith('orivon://wallet') && !window.isClosed())
      expect(walletPages()).toHaveLength(0)
      await popover.locator('.head [data-key="send"]').click()
      expect(await waitFor(async () => (await loadStarts(app)).includes('orivon://wallet/send'), 20_000), 'a tab began to load orivon://wallet/send').toBe(true)
      expect(await waitFor(() => walletPages().length === 1, 20_000)).toBe(true)
      expect(await waitFor(() => popoverOf(app) === undefined)).toBe(true)
      // The tab reads the Send view's own address and draws the view's To field: the button opens the form, not the wallet's first page.
      const [tab] = walletPages() as [Page]
      expect(tab.url()).toBe('orivon://wallet/send')
      await tab.locator('#send-to').waitFor({ state: 'visible', timeout: 20_000 })
      // Nothing the popover could write reaches the address: the one load it asked for is main's own address for the word.
      expect((await loadStarts(app)).filter((address) => address.startsWith('orivon://wallet'))).toEqual(['orivon://wallet/send'])
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS)

const withTestnets = async (dir: string): Promise<void> => {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'developer.ethTestnets': true } }))
}

it('offers the Ethereum networks only while test networks are on, and prices nothing on a test network', async () => {
  await withFixtures(async (fixtures) => {
    const plain = await launchShell({ env: chainEnv(fixtures) })
    try {
      await waitForWalletProviders(plain.app)
      const popover = await openPopover(plain.app, plain.chrome)
      await popover.locator('.row[data-chain="nostr"]').waitFor()
      expect(await popover.locator('.networks').count()).toBe(0)
    } finally {
      await closeElectron(plain.app)
    }
    const { app, chrome } = await launchShell({ env: chainEnv(fixtures), seedProfile: withTestnets })
    try {
      await waitForWalletProviders(app)
      const popover = await openPopover(app, chrome)
      await popover.locator('.networks').waitFor()
      expect(await popover.locator('.network').allTextContents()).toEqual(['Mainnet', 'Sepolia', 'Hoodi'])
      expect(await popover.locator('[data-key="network-mainnet"]').getAttribute('aria-checked')).toBe('true')
      await balanceOf(popover, 'ethereum').and(popover.locator('[data-state="ready"]')).waitFor({ timeout: 30_000 })
      // The price is read once the balance is known, from the prices node's own page, so the dollar line follows the balance.
      await popover.locator('.row[data-chain="ethereum"] .fiat').waitFor({ timeout: 30_000 })
      expect(await popover.locator('.row[data-chain="ethereum"] .fiat').count()).toBe(1)
      await popover.locator('[data-key="network-sepolia"]').click()
      await popover.locator('[data-key="network-sepolia"][aria-checked="true"]').waitFor()
      expect(await popover.locator('[data-key="network-mainnet"]').getAttribute('aria-checked')).toBe('false')
      expect(await popover.locator('.fiat').count()).toBe(0)
      expect(await popover.locator('.badge[data-kind="verified"]').count()).toBe(0)
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS)

it('says the Ethereum node is off when nothing answers and leads to Settings, where it is switched on', async () => {
  await withFixtures(async (fixtures) => {
    const { app, chrome } = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ...fixtures.names.env } })
    try {
      const popover = await openPopover(app, chrome)
      const row = popover.locator('[data-key="node-off"]')
      await row.waitFor({ timeout: 30_000 })
      expect(await row.textContent()).toBe('Ethereum node off')
      await row.click()
      expect(await waitFor(() => app.windows().some((w) => !w.isClosed() && w.url().startsWith('orivon://settings') && w.url().endsWith('/web3')), 15_000)).toBe(true)
      expect(await waitFor(() => popoverOf(app) === undefined)).toBe(true)
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS)

/** A phrase the person imports in the wallet package's panel when nothing can seal one: the published test phrase of the Hardhat tools. */
const SETUP_PHRASE = 'test test test test test test test test test test test junk'

it('leads a profile with no account to the Accounts list, where the wallet package\'s setup imports a phrase that the popover then shows', async () => {
  const setup = await startWalletSetup()
  try {
    await withFixtures(async (fixtures) => {
      const run = await launchWallet(setup, { keyring: false, env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: fixtures.rpc.url, ...fixtures.names.env } })
      try {
        // Nothing can seal a phrase here, so the wallet package's Account made none: the popover says so and offers the way to one, with no addresses and no Send.
        expect(await walletAccountsOf(run.app)).toEqual([])
        const popover = await openPopover(run.app, run.chrome)
        expect(await popover.locator('.notice').textContent()).toBe('You do not have an account yet.')
        expect(await popover.locator('[data-key="set-up"]').textContent()).toBe('Set up an account')
        expect(await popover.locator('.row').count()).toBe(0)
        expect(await popover.locator('[data-key="send"]').count()).toBe(0)

        // The button closes the popover and opens the Accounts list, whose row of the wallet package offers its setup.
        await popover.locator('[data-key="set-up"]').click()
        expect(await waitFor(() => popoverOf(run.app) === undefined)).toBe(true)
        const accounts = await waitForPageAt(run.app, 'orivon://settings/integrations/type/account')
        await accounts.waitForSelector('.irow')
        const { sheet, panel } = await pressSetup(run, accounts)
        await panel.getByLabel('Account name').fill('Imported')
        await panel.getByLabel('Recovery phrase to import').fill(SETUP_PHRASE)
        await panel.getByRole('button', { name: 'Import this phrase' }).click()
        expect(await waitFor(async () => ((await panel.locator('#notice').textContent()) ?? '').includes('for this run only'), 30_000)).toBe(true)
        await closeSetup(run, sheet)

        // The popover now shows the account the setup made, with its addresses.
        const again = await openPopover(run.app, run.chrome)
        await again.locator('.row[data-chain="nostr"]').waitFor()
        expect(await again.locator('h1').textContent()).toBe('Imported')
        expect(await again.locator('[data-key="set-up"]').count()).toBe(0)
      } finally {
        await closeElectron(run.app)
      }
    })
  } finally {
    await setup.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('in a private window says only that the wallet is not available, tells how to turn it on while the switch is off, and reads nothing', async () => {
  await withFixtures(async (fixtures) => {
    const { app, chrome } = await launchPrivateWithWallet(false, { env: { ...FAKE_KEYRING, ...chainEnv(fixtures) } })
    try {
      const popover = await openPopover(app, chrome)
      expect(await popover.locator('.notice').textContent()).toBe(PRIVATE_NOTICE)
      expect(await popover.locator('.hint').textContent()).toBe(PRIVATE_HINT)
      expect(await popover.locator('.row, .copy, .balance').count()).toBe(0)
      expect(await popover.locator('[data-key="send"]').count()).toBe(0)
      expect(fixtures.esplora.requests).toEqual([])
      expect(fixtures.rpc.calls.filter((call) => call.method === 'eth_getBalance' || call.method === 'eth_getProof')).toEqual([])
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS)

it('in a private window where the Account is allowed says it works on sites there, without a hint, and still reads nothing', async () => {
  await withFixtures(async (fixtures) => {
    const { app, chrome } = await launchPrivateWithWallet(true, { env: { ...FAKE_KEYRING, ...chainEnv(fixtures) } })
    try {
      const popover = await openPopover(app, chrome)
      expect(await popover.locator('.notice').textContent()).toBe(PRIVATE_ALLOWED)
      expect(await popover.locator('.hint').count()).toBe(0)
      expect(await popover.locator('.row, .copy, .balance').count()).toBe(0)
      expect(await popover.locator('[data-key="send"]').count()).toBe(0)
      expect(fixtures.esplora.requests).toEqual([])
      expect(fixtures.rpc.calls.filter((call) => call.method === 'eth_getBalance' || call.method === 'eth_getProof')).toEqual([])
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS)

/** The wallet popover's window, in window coordinates. */
async function popoverBounds (app: ElectronApplication): Promise<{ y: number, height: number }> {
  const bounds = await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { y: number, height: number }, webContents?: { getURL: () => string } }>
    return views.find((v) => (v.webContents?.getURL() ?? '').includes('/wallet-popover/'))?.getBounds()
  })
  if (bounds === undefined) throw new Error('the wallet popover has no window')
  return bounds
}

it('sizes the payments page to its content before and after Dismiss asks for its second press, and keeps a page taller than the window scrollable with that button in view', async () => {
  const rpc = await startEthRpcFixture()
  const { app, chrome } = await launchShell({ env: paymentsEnv(rpc.url, 300) })
  const paying = await payingTab(app, chrome, 'popover-height')
  try {
    const begun = await begin(app, { origin: paying.origin, sender: paying.sender, legs: 1, stuck: true })
    expect(begun.ok).toBe(true)
    await answer(app, await waitConfirm(app), 'confirm')
    expect(await waitFor(async () => (await view(app)).items[0]?.actions.includes('dismiss') === true, 30_000)).toBe(true)

    const openPayments = async (): Promise<{ popover: Page, dismiss: Locator }> => {
      const popover = await openPopover(app, chrome)
      await popover.locator('[data-key="payments"]').click()
      const dismiss = popover.locator(`[data-key="dismiss-${begun.id ?? ''}"]`)
      await dismiss.waitFor({ timeout: 10_000 })
      expect(await popupSized(app, '/wallet-popover/')).toBe(true)
      return { popover, dismiss }
    }
    const closePopover = async (): Promise<void> => {
      await pressKey(app, '/wallet-popover/', 'Escape')
      expect(await waitFor(() => popoverOf(app) === undefined)).toBe(true)
    }
    /** Presses Dismiss once and reads while it asks for the second press; the arm lapses after a few seconds, and a read that came after it is made again. */
    const armedRead = async (popover: Page, dismiss: Locator): Promise<{ spare: number, scrolls: boolean, inView: boolean, height: number }> => {
      for (let tries = 0; tries < 3; tries++) {
        if (await dismiss.textContent() !== 'Press again to dismiss') await dismiss.click()
        await popover.getByText('Press again to dismiss').waitFor({ timeout: 10_000 })
        expect(await popupSized(app, '/wallet-popover/')).toBe(true)
        const spare = await spareBelowContent(popover)
        const look = await dismiss.evaluate((node) => {
          const page = document.querySelector<HTMLElement>('#page')
          const box = node.getBoundingClientRect()
          return { armed: node.textContent === 'Press again to dismiss', scrolls: page !== null && page.scrollHeight > page.clientHeight, inView: box.top >= 0 && box.bottom <= window.innerHeight }
        })
        if (look.armed) return { spare, scrolls: look.scrolls, inView: look.inView, height: (await popoverBounds(app)).height }
      }
      throw new Error('Dismiss did not stay armed long enough to be read')
    }

    const first = await openPayments()
    expect(Math.abs(await spareBelowContent(first.popover)), 'before the first press the popover is as tall as its content').toBeLessThanOrEqual(2)
    const unarmed = await popoverBounds(app)
    const wide = await armedRead(first.popover, first.dismiss)
    expect(Math.abs(wide.spare), 'after the first press the popover is as tall as its content').toBeLessThanOrEqual(2)
    expect(wide.scrolls).toBe(false)
    expect(wide.height).toBeGreaterThan(unarmed.height)
    await closePopover()

    // A screen with room for the page as it was but 20 px short of it as it is armed: the window's own minimum height is more than that.
    const winHeight = unarmed.y + wide.height - 20 + 8
    await app.evaluate(({ BaseWindow }, h) => {
      const win = BaseWindow.getAllWindows()[0]
      win?.setMinimumSize(500, 100)
      win?.setContentSize(1280, h)
    }, winHeight)
    expect(await waitFor(async () => await app.evaluate(({ BaseWindow }, h) => BaseWindow.getAllWindows()[0]?.getContentBounds().height === h, winHeight))).toBe(true)
    const second = await openPayments()
    expect(Math.abs(await spareBelowContent(second.popover)), 'a page that fits its window is as tall as its content').toBeLessThanOrEqual(2)
    const short = await armedRead(second.popover, second.dismiss)
    expect(short.height, 'the popover stops at the window edge').toBe(wide.height - 20)
    expect(short.scrolls, 'and its page scrolls').toBe(true)
    expect(short.inView, 'with the button that was pressed in view').toBe(true)
  } finally {
    await closeElectron(app)
    await paying.site.close()
    await rpc.close()
  }
}, QA_TEST_TIMEOUT_MS)
