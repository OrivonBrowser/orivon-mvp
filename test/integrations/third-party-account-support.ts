// What the specs of a third-party Account share: a rig of sites that offer the fixture Account, a launch that has the built-in Account
// beside it, the install of one of the sites, and the reads of what the Account's host did.
import type { ElectronApplication, Page } from 'playwright'
import { hex } from '@scure/base'
import { expect } from 'vitest'
import { schnorr } from '@noble/curves/secp256k1'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { testAccountSiteFiles, testNode } from '../apps/integrations/test-account/site.mjs'
import { ethChainSiteFiles } from '../apps/integrations/node-pages/eth-chain-site.mjs'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { seam } from './channel-support.js'
import { BTC_CRYPTO_ORIGIN, BTC_CRYPTO_SITE, btcCryptoSite } from './btc-crypto-support.js'
import { ETH_CRYPTO_ORIGIN, ETH_CRYPTO_SITE, ethCryptoSite } from './eth-crypto-support.js'
import { NOSTR_CRYPTO_ORIGIN, NOSTR_CRYPTO_SITE, nostrCryptoSite } from './nostr-crypto-support.js'

/** The name of the Ethereum node page's site on the rig: the key of its files, which no `.eth` name points at. */
export const ETH_NODE_SITE = 'ethnode'

export const KEYS_SITE = 'keys.eth'
export const KEYS_ORIGIN = `https://${KEYS_SITE}`
export const KEYS_PRINCIPAL = `integration:${KEYS_ORIGIN}#keys`
export const KEYS_PANEL = `${KEYS_ORIGIN}/panel.html`
/** A site that offers the Account and a network node, to see that the two share nothing. */
export const PAIR_SITE = 'pair.eth'
export const PAIR_ORIGIN = `https://${PAIR_SITE}`
export const PAIR_ACCOUNT = `integration:${PAIR_ORIGIN}#keys`
export const PAIR_NODE = `integration:${PAIR_ORIGIN}#node`
/** A site that offers the Account with its Ethereum key as well, so a dApp's `window.ethereum` can be answered by it. */
export const WAIT_SITE = 'wait.eth'
export const WAIT_ORIGIN = `https://${WAIT_SITE}`
export const WAIT_PRINCIPAL = `integration:${WAIT_ORIGIN}#keys`
/** A site that offers the Account with its Ethereum key listing `sign-many`, served in a rig started with `signMany`: its device signs a whole series from one call. */
export const MANY_SITE = 'many.eth'
export const MANY_ORIGIN = `https://${MANY_SITE}`
export const MANY_PRINCIPAL = `integration:${MANY_ORIGIN}#keys`
/** A site that offers the Account with a descriptor for Bitcoin's ECDSA keys under `m/84'/`, served in a rig started with `bitcoin`. */
export const BITCOIN_SITE = 'btcacct.eth'
export const BITCOIN_ORIGIN = `https://${BITCOIN_SITE}`
export const BITCOIN_PRINCIPAL = `integration:${BITCOIN_ORIGIN}#keys`
/** A site whose Account answers its first list only when a spec lets it (`releaseFirstList`). */
export const LATE_SITE = 'late.eth'
export const LATE_ORIGIN = `https://${LATE_SITE}`
export const LATE_PRINCIPAL = `integration:${LATE_ORIGIN}#keys`
/** A site whose Account fails its first list, which it holds until a spec lets it go, and answers the next. */
export const RETRY_SITE = 'retry.eth'
export const RETRY_ORIGIN = `https://${RETRY_SITE}`
export const RETRY_PRINCIPAL = `integration:${RETRY_ORIGIN}#keys`

/** A site whose Account keeps its keys on a device, none on this computer, so removing it says nothing of recovery phrases; served in a rig started with `device`. */
export const DEVICE_SITE = 'device.eth'
export const DEVICE_ORIGIN = `https://${DEVICE_SITE}`

/** A site whose Account keeps its keys here and also asks for a code: the install refuses it. */
export const GREEDY_SITE = 'greedy.eth'
export const GREEDY_ORIGIN = `https://${GREEDY_SITE}`

export interface AccountRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly rig: Rig
  close: () => Promise<void>
}

/** The launch options that choose which sites the rig serves. */
export type AccountSiteOptions = Pick<AccountLaunch, 'bitcoin' | 'signMany' | 'late' | 'device' | 'ethCrypto' | 'btcCrypto' | 'nostrCrypto' | 'ethNode'>

/**
 * The sites the rig serves: the Account alone, the Account beside a node, an Account that asks for more than its transport, and the Account with its Ethereum key. The options add:
 * - `bitcoin`: the Account that holds Bitcoin keys alone, and Bitcoin on the Account with its Ethereum key too;
 * - `signMany`, `late`, `device`: the Accounts those options describe;
 * - `ethCrypto`, `btcCrypto`, `nostrCrypto`: the site of the fixture Crypto of that coin;
 * - `ethNode`: the site of the Ethereum node that is a page, served by its own address and never by a name (`ETH_NODE_SITE`): `true` answers reads, `'chain'` also mines what it is sent.
 */
async function accountSites ({ bitcoin = false, signMany = false, late = false, device = false, ethCrypto = false, btcCrypto = false, nostrCrypto = false, ethNode = false }: AccountSiteOptions): Promise<Record<string, Awaited<ReturnType<typeof withDeclaredTree>>>> {
  return {
    keys: await withDeclaredTree(testAccountSiteFiles()),
    pair: await withDeclaredTree(testAccountSiteFiles({ appId: 'pair.fixture.example', others: [testNode()] })),
    greedy: await withDeclaredTree(testAccountSiteFiles({ appId: 'greedy.fixture.example', uses: [{ code: 'BTC_NET_0_1_READONLY', why: 'To look at the chain.' }] })),
    wait: await withDeclaredTree(testAccountSiteFiles({ appId: 'wait.fixture.example', ethereum: true, bitcoin })),
    ...(ethCrypto ? { ethcrypto: await ethCryptoSite() } : {}),
    ...(btcCrypto ? { btccrypto: await btcCryptoSite() } : {}),
    ...(nostrCrypto === false ? {} : { nostrcrypto: await nostrCryptoSite({ testDoor: nostrCrypto === 'door' }) }),
    ...(ethNode === false ? {} : { [ETH_NODE_SITE]: await withDeclaredTree(ethNode === 'chain' ? ethChainSiteFiles() : ethNodePageSiteFiles({ uses: [] })) }),
    ...(device ? { device: await withDeclaredTree(testAccountSiteFiles({ appId: 'device.fixture.example', keyHeld: 'device' })) } : {}),
    ...(bitcoin ? { btcacct: await withDeclaredTree(testAccountSiteFiles({ appId: 'btcacct.fixture.example', bitcoin: true })) } : {}),
    ...(signMany ? { many: await withDeclaredTree(testAccountSiteFiles({ appId: 'many.fixture.example', ethereum: true, signMany: true })) } : {}),
    ...(late ? { late: await withDeclaredTree(testAccountSiteFiles({ appId: 'late.fixture.example', ethereum: true, firstListHeld: true })), retry: await withDeclaredTree(testAccountSiteFiles({ appId: 'retry.fixture.example', ethereum: true, firstListHeld: true, firstListFails: true })) } : {})
  }
}

export interface AccountLaunch {
  readonly scheme?: 'light' | 'dark'
  /** A profile kept by an earlier launch. */
  readonly reuse?: string
  /** Extra command-line arguments, `--orivon-private` among them. */
  readonly args?: readonly string[]
  /** The rig serves the site whose Account keeps its keys on a device. */
  readonly device?: boolean
  /** The rig serves the site whose Account also holds Bitcoin keys, and the site of the Account with its Ethereum key (`WAIT_SITE`) declares Bitcoin as well. */
  readonly bitcoin?: boolean
  /** The rig serves the site whose Account answers its first list only when a spec releases it (`releaseFirstList`), and the one whose Account then fails it. */
  readonly late?: boolean
  /** The rig serves the site whose Account signs several requests in one call. */
  readonly signMany?: boolean
  /** The rig serves the site of the fixture Ethereum Crypto (`installEthCrypto` installs it). */
  readonly ethCrypto?: boolean
  /** The rig serves the site of the fixture Bitcoin Crypto (`installBtcCrypto` installs it). */
  readonly btcCrypto?: boolean
  /** The rig serves the site of the fixture Nostr Crypto (`installNostrCrypto` installs it); `'door'`: the one whose pages also have the door `TestProviders.CoinProvider`. */
  readonly nostrCrypto?: boolean | 'door'
  /** The rig serves the site of the Ethereum node that is a page (`installEthNode` in `eth-node-support.ts` installs it, from `ethNodeOrigin(rig, ETH_NODE_SITE)`); `'chain'`: the node that holds a chain and mines what it is sent (`eth-chain-support.ts`). */
  readonly ethNode?: boolean | 'chain'
  /** The built-in Account holds no account, so an installed Account is the only one that answers a wallet code and no question draws a picker. */
  readonly noBuildAccount?: boolean
  /** More of the environment the shell starts with. */
  readonly env?: Readonly<Record<string, string>>
  /** Writes more into the new profile before the shell starts: a kept file. */
  readonly seed?: (dir: string) => void | Promise<void>
}

/** Starts the shell on `rig`, with the published test phrase in the built-in Account and loopback sites allowed. */
export async function launchAccountApp (rig: Rig, options: AccountLaunch = {}): Promise<ElectronApplication> {
  const sites = [[KEYS_SITE, KEYS_ORIGIN, 'keys'], [PAIR_SITE, PAIR_ORIGIN, 'pair'], [GREEDY_SITE, GREEDY_ORIGIN, 'greedy'], [WAIT_SITE, WAIT_ORIGIN, 'wait'], ...(options.device === true ? [[DEVICE_SITE, DEVICE_ORIGIN, 'device']] : []), ...(options.bitcoin === true ? [[BITCOIN_SITE, BITCOIN_ORIGIN, 'btcacct']] : []), ...(options.signMany === true ? [[MANY_SITE, MANY_ORIGIN, 'many']] : []), ...(options.late === true ? [[LATE_SITE, LATE_ORIGIN, 'late'], [RETRY_SITE, RETRY_ORIGIN, 'retry']] : []), ...(options.ethCrypto === true ? [[ETH_CRYPTO_SITE, ETH_CRYPTO_ORIGIN, 'ethcrypto']] : []), ...(options.btcCrypto === true ? [[BTC_CRYPTO_SITE, BTC_CRYPTO_ORIGIN, 'btccrypto']] : []), ...(options.nostrCrypto === true || options.nostrCrypto === 'door' ? [[NOSTR_CRYPTO_SITE, NOSTR_CRYPTO_ORIGIN, 'nostrcrypto']] : [])] as const
  const app = await launchPhase(rig, {
    names: Object.fromEntries(sites.map(([site, , id]) => [site, id])),
    owners: ownedByPublisher(...sites.map(([site]) => site)),
    ...(options.scheme === undefined ? {} : { scheme: options.scheme }),
    ...(options.reuse === undefined ? {} : { reuse: options.reuse }),
    ...(options.args === undefined ? {} : { args: [...options.args] }),
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: options.noBuildAccount === true ? '' : PHRASE, ...options.env }
  })
  try {
    for (const [, origin, id] of sites) {
      await devGrant(app, grantRequest(origin, manifestOf(`app.orivon.integrations.accounts.${id}`, `Accounts ${id}`)))
    }
  } catch (error) {
    await closeElectron(app)
    throw error
  }
  return app
}

/** The sites of the rig, served and waiting for a launch. */
export async function startAccountSites (options: AccountSiteOptions = {}): Promise<Rig> {
  return await startRig(await accountSites(options), {})
}

/** Launches the shell on a new rig. Nothing is installed yet. */
export async function launchAccountRig (options: Pick<AccountLaunch, 'scheme' | 'noBuildAccount' | 'env' | 'seed' | 'args'> & AccountSiteOptions = {}): Promise<AccountRun> {
  const rig = await startAccountSites(options)
  let app: ElectronApplication
  try {
    app = await launchAccountApp(rig, options)
  } catch (error) {
    await rig.close()
    throw error
  }
  return {
    app,
    chrome: findChrome(app),
    rig,
    close: async () => {
      await closeElectron(app)
      await rig.close()
    }
  }
}

/** The name the fixture Account gives itself. */
export const FIXTURE_ACCOUNT_NAME = 'Fixture Keys'

/**
 * Answers the question of a wallet code with the installed Account named `name` and `answer` (Allow on this site unless said): picked among those that could answer when the question draws a
 * picker (two Accounts could), else the question's one line must name that Account as the one that answers.
 */
export async function allowWithAccount (app: ElectronApplication, name = FIXTURE_ACCOUNT_NAME, answer: 'Allow on this site' | 'Only this time' = 'Allow on this site'): Promise<void> {
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  const options = question.locator('.q .q-option')
  if (await options.count() > 0) {
    await options.filter({ hasText: name }).first().click()
  } else {
    const facts = await question.locator('.q .q-fact').allTextContents()
    expect(facts.some((fact) => fact.includes(`(${name} from `)), `the one Account that answers is ${name}: ${JSON.stringify(facts)}`).toBe(true)
  }
  await answerQuestion(app, answer)
}

export interface InstallResult { readonly outcome: string, readonly message?: string, readonly reason?: string }

/** Installs what the site at `origin` offers, the question answered Add to browser. */
export async function installFrom (app: ElectronApplication, origin: string, ids: readonly string[]): Promise<InstallResult> {
  return await seam<InstallResult>(app, 'install', `${origin}/`, ids)
}

/** What the host of `principal` did, as its own page reports it. */
export async function accountState (app: ElectronApplication, principal: string): Promise<{ keyReads: number, listReads: number, operations: Array<{ path: string, kind: number }>, asked: string[], cancelled: string[], siteCoin: { asked: Array<{ path: string, payloadType: string, payload: string }> }, heardOn?: unknown, stored: Record<string, string> }> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam(app, 'call', principal, 'accountState')
}

/** Makes the Account lie about what it signs or which key it holds, take `holdMs` to answer a request for a signature, or (`answerAfterCancel`) keep its Ethereum device at work for an answer after the call is over. */
export async function misbehave (app: ElectronApplication, principal: string, change: { lieAboutSignature?: boolean, otherKeyEveryRead?: boolean, holdMs?: number, answerAfterCancel?: boolean }): Promise<void> {
  await seam(app, 'start', principal)
  await seam(app, 'call', principal, 'accountBehaviour', change)
}

/** Lets the Account of `principal`, on a site that holds back its first list (`LATE_SITE`, `RETRY_SITE`), end it: with an answer, or with an error on a site whose Account fails it. */
export async function releaseFirstList (app: ElectronApplication, principal: string): Promise<void> {
  await seam(app, 'start', principal)
  await seam(app, 'call', principal, 'accountReleaseList')
}

/** Whether `signature` of the event `id` verifies under the x-only key `pubkey`, all as the hex a page was given. */
export function verifies (signature: string, id: string, pubkey: string): boolean {
  try {
    return schnorr.verify(hex.decode(signature), hex.decode(id), hex.decode(pubkey))
  } catch {
    return false
  }
}

/** An Account as Integrations > Accounts lists it: its name, and where it comes from as a question words a place, the host it was installed from or `this computer` for the one built in. */
export interface ListedAccount { readonly name: string, readonly where: string }

const ACCOUNTS_PAGE = '.type-title:text-is("Accounts")'

/** The Accounts the page of Integrations > Accounts lists, in the order it draws them, read from the page drawn again from the registry; the tab it opens is closed again. */
export async function accountsListed (app: ElectronApplication, chrome: Page): Promise<ListedAccount[]> {
  const page = await openIntegrations(app, chrome, '/type/account')
  await page.waitForSelector(ACCOUNTS_PAGE)
  await page.reload()
  await page.waitForSelector(ACCOUNTS_PAGE)
  await page.waitForSelector('.irow')
  const tab = await activeTabId(chrome)
  try {
    const rows = page.locator('.irow')
    const listed: ListedAccount[] = []
    for (let at = 0; at < await rows.count(); at += 1) {
      const name = ((await rows.nth(at).locator('.row-name').first().textContent()) ?? '').trim()
      // The line reads the kind of keys, then where the Account comes from: the host of its site, or "Built in".
      const place = ((await rows.nth(at).locator('.row-origin').first().textContent()) ?? '').trim().split(' · ').at(-1) ?? ''
      listed.push({ name, where: place === 'Built in' ? 'this computer' : place })
    }
    return listed
  } finally {
    await closeSiteTab(app, chrome, tab, 'orivon://settings')
  }
}
