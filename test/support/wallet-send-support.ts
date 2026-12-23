// What the specs of the wallet page's Send view share: a rig whose Orivon's ENS answers `pay.eth` and `nobody.eth` from the test build's fixture names and whose installed name resolver answers
// `shop.fixturens` (installed from a fixture `.eth` name in a run of its own, as the payment-account specs do), the Ethereum fixture chain a payment needs, and the readers of the form and its card.
// Started with `fixtures`, the rig also serves the fixture Account (test/apps/integrations/test-account/) and the fixture Ethereum Crypto (test/apps/integrations/eth-crypto-fixture/), installs both in
// the run that installs the resolver, and gives the Account's device key again in every run, so the only account that pays is the fixture Account's and the spec plays its device. With `bitcoin` as well
// the Account serves Bitcoin keys and the Bitcoin Crypto is the fixture Crypto of a site (test/apps/integrations/btc-crypto-fixture/), so the form pays Bitcoin from the fixture Account too.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { testAccountSiteFiles } from '../apps/integrations/test-account/site.mjs'
import { BTC_CRYPTO_ORIGIN, BTC_CRYPTO_SITE, btcCryptoSite, giveBitcoinKeys } from '../integrations/btc-crypto-support.js'
import { ETH_CRYPTO_ORIGIN, ETH_CRYPTO_SITE, ethCryptoSite } from '../integrations/eth-crypto-support.js'
import { installFixtureWallet } from '../integrations/fixture-wallet-support.js'
import { paymentsEnv } from '../integrations/payments-support.js'
import { giveDeviceKey } from '../integrations/third-party-account-series-support.js'
import { WAIT_ORIGIN, WAIT_PRINCIPAL, WAIT_SITE } from '../integrations/third-party-account-support.js'
import { SITE_PUBLISHER, launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { APP_CLOSE_RACE_MS, closeElectronApp } from './e2e-helpers.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from './question-support.js'
import { findChrome, waitFor } from './smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from './web3sites-kept-support.js'

/** The `.eth` name the resolver's site is installed from. */
export const RESOLVER_SITE = 'fixturens-resolver.eth'
export const CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
export const LOWER = CHECKSUMMED.toLowerCase()
export const BITCOIN = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
export const SHOP = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
export const WRONG_CHECKSUM = '0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
export const ZERO = '0x0000000000000000000000000000000000000000'
export const USDC_CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
/** What the resolver writes in every answer: the name of a provider the person trusts, which an installed resolver may not be shown as, and no claim of proof, so the sends these specs run are the ones whose answer is not proven. */
const CLAIM = { by: "Orivon's ENS resolver", proven: false, block: 7 }

export interface SendRig {
  readonly rig: Rig
  /** The codes whose lines the Send form pays from once the Wallet System has read them: both coins with the build's Account, Ethereum alone with the fixture Account, and both with the fixture Account that serves Bitcoin keys. */
  readonly lines: readonly string[]
  /** Starts a run that installs the resolver and ends it, keeping the profile for the runs that follow. */
  install: () => Promise<string>
  /** A run on a profile that holds the installed resolver, with the Ethereum fixture chain and the Account's test phrase. */
  launch: (profile: string, scheme?: 'light' | 'dark') => Promise<ElectronApplication>
  close: () => Promise<void>
}

/**
 * The rig for a Send view run. Orivon's ENS answers `pay.eth` on Ethereum and Bitcoin and `nobody.eth` on Bitcoin only; the resolver's site is itself a `.eth` name, and `accounts` adds to (or replaces) the names it answers a payment account for.
 * With `fixtures` the shell pays from the fixture Account through the fixture Ethereum Crypto, or with `walletCryptos` through the wallet package's Cryptos, and the built-in Account holds no account.
 */
export async function startSendRig (rpcUrl: string, accounts: Record<string, Record<string, string>> = {}, options: { readonly fixtures?: boolean, readonly bitcoin?: boolean, readonly walletCryptos?: boolean } = {}): Promise<SendRig> {
  const fixtures = options.fixtures === true
  const bitcoin = fixtures && options.bitcoin === true
  const siteCryptos = fixtures && options.walletCryptos !== true
  const resolver = await withDeclaredTree(fixturensResolverFiles({
    codes: ['NAMES_0_1', 'NAMES_PAY_0_1'],
    claim: CLAIM,
    accounts: { 'shop.fixturens': { 60: SHOP.toLowerCase() }, ...accounts }
  }))
  const rig = await startRig({ resolver, ...(fixtures ? { keys: await withDeclaredTree(testAccountSiteFiles({ appId: 'wait.fixture.example', ethereum: true, bitcoin })) } : {}), ...(siteCryptos ? { ethcrypto: await ethCryptoSite(), ...(bitcoin ? { btccrypto: await btcCryptoSite() } : {}) } : {}) }, {})
  // The resolver's site is controlled by an account, so its install proves who publishes it and its row is kept; so are the fixture Account's and the fixture Crypto's.
  const owned = (site: string): { contenthash: string, owner: string } => ({ contenthash: `ipfs://${rig.gateway.roots[site] ?? ''}`, owner: SITE_PUBLISHER })
  const names = { [RESOLVER_SITE]: owned('resolver'), ...(fixtures ? { [WAIT_SITE]: owned('keys') } : {}), ...(siteCryptos ? { [ETH_CRYPTO_SITE]: owned('ethcrypto'), ...(bitcoin ? { [BTC_CRYPTO_SITE]: owned('btccrypto') } : {}) } : {}), 'pay.eth': { 'addr.60': LOWER, 'addr.0': BITCOIN }, 'nobody.eth': { 'addr.0': BITCOIN } }
  const env = { ...paymentsEnv(rpcUrl), ...(fixtures ? { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: '' } : {}), ORIVON_TEST_PAYMENTS_RECEIPTS: 'provable', ORIVON_TEST_ETH_FIXTURES: JSON.stringify(names) }
  return {
    rig,
    lines: fixtures && !bitcoin ? ['ETH_0_1'] : ['ETH_0_1', 'BTC_0_1'],
    async install () {
      const app = await launchPhase(rig, { names: {}, env })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `https://${RESOLVER_SITE}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall.outcomes.some((outcome) => outcome.outcome === 'installed'))) === true, 90_000)).toBe(true)
      if (fixtures) {
        const cryptoSites: Array<[string, string]> = siteCryptos ? [[ETH_CRYPTO_ORIGIN, 'ethcrypto']] : []
        if (siteCryptos && bitcoin) cryptoSites.push([BTC_CRYPTO_ORIGIN, 'btccrypto'])
        const origins: Array<[string, string]> = [[WAIT_ORIGIN, 'keys'], ...cryptoSites]
        for (const [origin, id] of origins) await devGrant(app, grantRequest(origin, manifestOf(`app.orivon.integrations.accounts.${id}`, `Accounts ${id}`)))
        await installFixtureWallet(app, findChrome(app), { bitcoin, walletCryptos: options.walletCryptos === true })
      }
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      return profile
    },
    async launch (profile, scheme) {
      const app = await launchPhase(rig, { names: {}, reuse: profile, env, ...(scheme === undefined ? {} : { scheme }) })
      await stubNativeDialogs(app)
      // The host of the fixture Account holds no key of its own: the device's is given again in each run, before the form reads the account it pays from.
      if (fixtures) await giveDeviceKey(app, WAIT_PRINCIPAL)
      if (bitcoin) await giveBitcoinKeys(app, WAIT_PRINCIPAL)
      return app
    },
    close: async () => { await rig.close() }
  }
}

type Orivon = { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }
export const ask = async (page: Page, command: Record<string, unknown>): Promise<Record<string, unknown>> =>
  await page.evaluate(async (sent) => await (window as unknown as Orivon).orivonInternal.request('wallet', sent), command) as Record<string, unknown>

/** Opens the wallet page at `path` in a tab and waits for its view to be drawn (a heading), whichever notice or form it holds. */
export async function openWallet (app: ElectronApplication, chrome: Page, path = '/send'): Promise<Page> {
  await chrome.evaluate((at) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet', at) }, path)
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://wallet') && !window.isClosed()))).toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://wallet') && !window.isClosed()) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector('.view h2')
  return page
}

export const textOf = async (page: Page, selector: string): Promise<string> => ((await page.locator(selector).first().textContent()) ?? '').replace(/\s+/g, ' ').trim()

/** Types `text` as the recipient and asks at once, then waits for the card or the sentence that answers it. */
export async function lookUp (wallet: Page, text: string): Promise<void> {
  await wallet.fill('#send-to', text)
  await wallet.press('#send-to', 'Enter')
  await wallet.waitForSelector('.send-card, .send-refusal')
}

/** What the card says, part by part: an empty string for a part it does not draw. */
export async function cardOf (wallet: Page): Promise<{ name: string, account: string, by: string, proof: string, caution: string }> {
  const part = async (selector: string): Promise<string> => await wallet.locator(selector).count() === 0 ? '' : await textOf(wallet, selector)
  return {
    name: await part('.send-card .send-card-name'),
    account: await part('.send-card .send-card-account .addr'),
    by: await part('.send-card .send-card-by'),
    proof: await part('.send-card .send-card-proof'),
    caution: await part('.send-card .send-card-caution')
  }
}

export const continueOff = async (wallet: Page): Promise<boolean> => await wallet.locator('#send-continue').isDisabled()

/**
 * Opens the wallet page at the Send form once the Wallet System's first reads have given it the lines it pays from, for each of `codes`. The wallet package's Address lists are described some seconds after a profile's
 * first start, and the page keeps the context it read when the view was opened: a form opened earlier says no account can pay yet, or has no line for one chain and so keeps Continue off. The
 * page is therefore asked for the context until both lines are there, and opened again at `path`, which draws the form from them.
 */
export async function openSendView (app: ElectronApplication, chrome: Page, path = '/send', codes: readonly string[] = ['ETH_0_1', 'BTC_0_1']): Promise<Page> {
  const wallet = await openWallet(app, chrome, path)
  let lines: unknown
  const read = async (): Promise<boolean> => {
    const context = await ask(wallet, { type: 'send.context' })
    lines = context['from']
    const held = lines as Record<string, unknown> | undefined
    return held !== undefined && codes.every((code) => held[code] !== undefined)
  }
  expect(await waitFor(read, 60_000), `the lines the form pays from: ${JSON.stringify(lines)}`).toBe(true)
  await wallet.goto(`orivon://wallet${path}`)
  await wallet.waitForSelector('#send-to')
  return wallet
}
