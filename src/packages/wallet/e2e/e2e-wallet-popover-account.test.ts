// The wallet popover over the wallet package's recovery-phrase Account: the account's three addresses with what each chain holds and who
// vouched for it, a copy that puts main's own address on the clipboard, the nudge to back up a kept Account that holds coins, the Ethereum
// networks that appear with test networks on, and a profile with no account, which the popover leads to the package's setup where an imported
// phrase is then shown. The Ethereum chain is a JSON-RPC fixture, which a light client could never prove, so its answer is never marked
// verified; the Bitcoin chain is an Esplora fixture on loopback. The Account holds the published BIP-39 test phrase, except in the test that
// keeps an Account made in the run, which has not been backed up.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-wallet-popover-account.test.ts
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { pressKey } from '../../../../test/support/e2e-helpers.js'
import { waitForPageAt } from '../../../../test/integrations/panel-support.js'
import { WALLET_ACCOUNT_NAME, accountsOf as walletAccountsOf, closeSetup, launchWallet, pressSetup, startWalletSetup, waitForWalletProviders, walletAccountNamed } from '../../../../test/integrations/wallet-package-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { balanceOf, chainEnv, openPopover, popoverOf, withFixtures } from '../../../../test/support/wallet-popover-support.js'

const ETH_ADDRESS_0 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const BTC_ADDRESS_0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const FAKE_KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const MAX_ADDRESSES = 20

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('shows the account\'s three addresses with what each chain holds, marks no fixture answer verified, and copies main\'s own address', async () => {
  await withFixtures(async (fixtures) => {
    const { app, chrome } = await launchShell({ env: chainEnv(fixtures) })
    try {
      await waitForWalletProviders(app)
      const popover = await openPopover(app, chrome)
      await popover.locator('.row[data-chain="nostr"]').waitFor()
      expect(await popover.locator('h1').textContent()).toBe(WALLET_ACCOUNT_NAME)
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

it('offers to back up a kept Account that holds coins and has not been backed up', async () => {
  await withFixtures(async (fixtures) => {
    // No phrase is handed to the launch and a keyring can seal, so the wallet package's first run keeps one account made here, which has not been backed up.
    const { app, chrome } = await launchShell({ env: { ...chainEnv(fixtures), ORIVON_TEST_WALLET_MNEMONIC: '', ...FAKE_KEYRING } })
    try {
      await waitForWalletProviders(app)
      expect(await waitFor(async () => (await walletAccountsOf(app)).some((account) => !account.backedUp), 60_000), 'the wallet package kept an account that is not backed up').toBe(true)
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
        expect(await again.locator('h1').textContent()).toBe(walletAccountNamed('Imported'))
        expect(await again.locator('[data-key="set-up"]').count()).toBe(0)
      } finally {
        await closeElectron(run.app)
      }
    })
  } finally {
    await setup.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)
