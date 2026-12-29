// What the wallet popover shows, built from what the wallet holds: the account, its main addresses, what each holds, and the
// last things it signed. Privacy is decided here from the window's runtime before the wallet service is asked, never from the
// popover or from an empty list of accounts, which reads as needing setup.
import type { CoinAsset, StandardCode } from '../../contracts/index.js'
import type { AccountProvider } from '../../wallet/account.js'
import { MAIN_GROUP_ID, counterOf, groupOf, indexOf } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import type { SigningLogEntry } from '../../wallet/signing-log-entry.js'
import { compatibleAccounts } from '../../wallet/triage.js'
import type { TriageSources } from '../../wallet/triage.js'
import { ago } from '../verifier/status-view.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { mainIndexes } from './holdings.js'
import type { ChainBalance, HeldAsset, HoldingsQuery, WalletHoldings } from './holdings.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import { ACCOUNTS_ADDRESS } from './wallet-notice.js'
import { accountName } from './address-views.js'
import type { WalletService } from './wallet-service.js'
import { provenByOf } from '../../standards/coins/index.js'
import { WALLET_CODES, createDeriver, codesServedBy } from './wallet-addresses.js'
import type { AccountRef, WalletCode } from './wallet-addresses.js'
import { PRIVATE_ALLOWED, PRIVATE_HINT, PRIVATE_NOTICE, dollarsOf, formatUnits, shortAddress, shown } from './wallet-popover-view.js'
import type { AccountView, ActivityView, BalanceView, NetworkOption, PopoverChain, PopoverView, RowView, WalletNetwork, WalletTarget } from './wallet-popover-view.js'

const RECENT = 5
const LOG_WINDOW = 100
const MAINNET = 'mainnet'

export interface SummaryDeps {
  /** The runtime of this window is a private session. */
  readonly isPrivate: boolean
  /** Whether any Account has its switch Allow in private windows on, which a private window can only report. */
  readonly allowedInPrivate: () => boolean
  readonly sources: () => Promise<TriageSources>
  readonly accountOf: (entryId: string) => AccountProvider | undefined
  readonly speller: WalletService['speller']
  readonly triage: () => TriageState
  readonly holdings: Pick<WalletHoldings, 'peek' | 'read'>
  /** What the active Cryptos declare can be held. */
  readonly assets: () => readonly CoinAsset[]
  /** The title of a code, as its standard gives it. */
  readonly title: (code: StandardCode) => string
  /** The newest lines of the signing log first, at most `limit`. */
  readonly recent: (limit: number) => readonly SigningLogEntry[]
  /** Whether the person has Ethereum test networks on (`developer.ethTestnets`). */
  readonly testnets: () => boolean
  /** How the node that answers the network module `module` is: running, starting or syncing, or off. */
  readonly nodeWord: (module: string) => 'on' | 'starting' | 'off'
  readonly now: () => number
}

export interface Selection {
  readonly account?: string
  readonly network?: string
}

/** What a built view lets main check an instruction against: the popover names rows, main finds their values here. */
export interface Shown {
  readonly account: AccountRef
  readonly accounts: readonly string[]
  readonly network: WalletNetwork
  readonly networks: readonly WalletNetwork[]
  readonly addresses: Readonly<Partial<Record<PopoverChain, string>>>
}

export interface Built {
  readonly view: PopoverView
  readonly shown?: Shown
}

export const refOf = (ref: AccountRef): string => `${ref.entryId}\n${ref.accountId}`

export function parseRef (text: unknown): AccountRef | undefined {
  if (typeof text !== 'string' || text.length > 1200) return undefined
  const cut = text.indexOf('\n')
  return cut < 1 || cut === text.length - 1 ? undefined : { entryId: text.slice(0, cut), accountId: text.slice(cut + 1) }
}

/** The network an asset names after its `@`, or mainnet. */
const networkOf = (asset: CoinAsset): string => asset.asset.split('@')[1] ?? MAINNET

/** The coin of a code on a network: the first asset the Crypto lists there, else the first it lists on mainnet. */
function coinOn (assets: readonly CoinAsset[], code: StandardCode, network: WalletNetwork): CoinAsset | undefined {
  const own = assets.filter((asset) => asset.code === code)
  return own.find((asset) => networkOf(asset) === network) ?? own.find((asset) => networkOf(asset) === MAINNET)
}

/** The networks the switcher offers: mainnet, then each test network an asset is declared on, each with the title of the code that declares it. */
function networksOf (assets: readonly CoinAsset[], title: SummaryDeps['title']): readonly NetworkOption[] {
  const tests = new Map<string, NetworkOption>()
  let coin: string | undefined
  for (const asset of assets) {
    const id = networkOf(asset)
    if (asset.test !== true || tests.has(id)) continue
    coin ??= title(asset.code)
    tests.set(id, { id, label: asset.title, title: `${title(asset.code)} ${asset.title}` })
  }
  return [{ id: MAINNET, label: 'Mainnet', title: coin === undefined ? 'Mainnet' : `${coin} Mainnet` }, ...tests.values()]
}

const NOUNS: Readonly<Record<string, string>> = {
  'eth-transaction': 'a transaction',
  'btc-psbt': 'a transaction',
  'btc-swap-refund': 'a transaction',
  'eth-personal-message': 'a message',
  'btc-bip322': 'a message',
  'btc-bip137': 'a message',
  'eth-typed-data': 'typed data',
  'nostr-event': 'a Nostr event',
  'digest-ecdsa': 'a digest',
  'digest-schnorr': 'a digest'
}

const CIPHER_NOUN = 'a private message'
const VERBS: Readonly<Record<string, { readonly done: string, readonly plain: string }>> = {
  sign: { done: 'Signed', plain: 'sign' },
  encrypt: { done: 'Encrypted', plain: 'encrypt' },
  decrypt: { done: 'Decrypted', plain: 'decrypt' }
}

function activityOf (entry: SigningLogEntry, now: number): ActivityView {
  const noun = entry.kind === 'cipher' ? CIPHER_NOUN : NOUNS[entry.operation] ?? 'something'
  const verb = VERBS[entry.kind === 'cipher' ? entry.operation : 'sign'] ?? { done: 'Signed', plain: 'sign' }
  const parsed = parsePrincipal(entry.principal)
  const origin = parsed?.kind === 'site' || parsed?.kind === 'integration' ? parsed.origin : entry.principal
  let site = origin
  try {
    site = new URL(origin).host
  } catch {
    // A principal that is not an address is shown as it is, bounded.
  }
  const text = entry.outcome === 'signed' ? `${verb.done} ${noun}` : entry.outcome === 'rejected' ? `Rejected ${noun}` : `Could not ${verb.plain} ${noun}`
  return { text, site: shown(site, 60), ago: ago(Math.max(0, now - entry.at)), outcome: entry.outcome === 'signed' ? 'Signed' : entry.outcome === 'rejected' ? 'Rejected' : 'Failed' }
}

/** The index of the main address of a code: the main group's, or the one it takes at the first ask. */
function mainIndex (triage: TriageState, code: string): number {
  const main = groupOf(triage, MAIN_GROUP_ID)
  return (main === undefined ? undefined : indexOf(main, code)) ?? counterOf(triage, code)
}

function nodeLabel (title: string, name: string, level: number | null): string {
  const cleaned = shown(name.replace(/\s*\([^)]*\)\s*$/, ''), 40)
  // A node names itself: one that calls itself verified must not read as the checked answer next to its amount.
  const plain = /verif/i.test(cleaned) ? `Your ${title} node` : cleaned
  return level === null ? `${plain}, not rated` : `${plain} L${String(level)}`
}

function balanceView (code: StandardCode, title: string, coin: CoinAsset, { balance, usd }: HeldAsset, mainnet: boolean, deps: Pick<SummaryDeps, 'nodeWord'>): BalanceView {
  // A code whose reads can be proven waits on the node that proves them: its rows say that the node is syncing, or off.
  const provenBy = provenByOf(code)
  const node = provenBy === undefined ? undefined : deps.nodeWord(provenBy)
  const syncing = node === 'starting'
  if (balance.state === 'pending') return { state: 'loading', words: syncing ? 'verifying...' : 'reading...' }
  // A read waits a few seconds for a proving node and gives up long before it has synced: the row keeps waiting and is read again.
  if (balance.state === 'none') return syncing ? { state: 'loading', words: 'verifying...' } : node === 'off' ? { state: 'node-off' } : { state: 'unavailable' }
  const price = mainnet ? usd : undefined
  const dollars = price === undefined || balance.units === 0n ? null : dollarsOf(balance.units, coin.decimals, price)
  return {
    state: 'ready',
    // Eight places for a coin of eight decimals, six for one with more.
    amount: formatUnits(balance.units, coin.decimals, coin.decimals > 8 ? 6 : coin.decimals),
    unit: coin.asset.split('@')[0] as string,
    ...(dollars === null ? {} : { fiat: `about ${dollars} USD` }),
    badge: balance.badge.kind === 'verified' ? { kind: 'verified' } : { kind: 'node', label: nodeLabel(title, balance.badge.name, balance.badge.level) }
  }
}

export interface WalletSummary {
  /** `reads` false builds from what is known and starts no read: a push after a balance landed. */
  build: (selection: Selection, reads?: boolean) => Promise<Built>
  /** Where a button leads: the wallet page, the Accounts list where an Account is set up and backed up, or the Send view. */
  addressOf: (to: WalletTarget) => string
}

export function createWalletSummary (deps: SummaryDeps): WalletSummary {
  async function build (selection: Selection, reads = true): Promise<Built> {
    if (deps.isPrivate) return { view: deps.allowedInPrivate() ? { state: 'private', notice: PRIVATE_ALLOWED } : { state: 'private', notice: PRIVATE_NOTICE, hint: PRIVATE_HINT } }

    const sources = await deps.sources()
    const offers = new Map<string, { readonly ref: AccountRef, readonly label: string, readonly backedUp: boolean }>()
    for (const code of WALLET_CODES) {
      for (const { offer } of compatibleAccounts(sources, code)) {
        const ref = { entryId: offer.entryId, accountId: offer.summary.id }
        if (!offers.has(refOf(ref))) offers.set(refOf(ref), { ref, label: shown(accountName(offer.summary), 60), backedUp: offer.summary.backedUp })
      }
    }
    const accounts = [...offers.values()]
    const chosen = accounts.find((account) => refOf(account.ref) === selection.account) ?? accounts[0]
    if (chosen === undefined) {
      return { view: { state: 'no-account' } }
    }

    const provider = deps.accountOf(chosen.ref.entryId)
    const assets = deps.assets()
    const networks = deps.testnets() ? networksOf(assets, deps.title) : [{ id: MAINNET, label: 'Mainnet', title: 'Mainnet' }]
    const network = networks.find((each) => each.id === selection.network)?.id ?? MAINNET
    const triage = deps.triage()
    const derive = provider === undefined ? undefined : createDeriver(sources, chosen.ref, provider, deps.speller)
    const served = codesServedBy(sources, chosen.ref)

    const rows: RowView[] = []
    const addresses: Partial<Record<PopoverChain, string>> = {}
    const pending: HoldingsQuery[] = []
    let holdsCoins = false
    for (const code of served) {
      const address = (await derive?.(code, mainIndex(triage, code)).catch(() => null))?.address
      if (address === undefined || derive === undefined) continue
      const name = deps.title(code)
      const chain = name.toLowerCase()
      addresses[chain] = address
      const row = { chain, name, address, short: shortAddress(address) }
      const coin = coinOn(assets, code, network)
      if (coin === undefined) {
        rows.push(row)
        continue
      }
      const query: HoldingsQuery = { accountKey: refOf(chosen.ref), code, asset: coin.asset, indexes: mainIndexes(triage, code), derive: async (index) => await derive(code, index) }
      const held = deps.holdings.peek(query)
      if (held.balance.state === 'pending') pending.push(query)
      if (held.balance.state === 'ready' && held.balance.units > 0n) holdsCoins = true
      rows.push({ ...row, balance: balanceView(code, name, coin, held, network === MAINNET, deps) })
    }
    // The reads start from here and nowhere else: the popover asks for its view only while it is shown, so the burst is the one the notice describes.
    if (reads) for (const query of pending) deps.holdings.read(query).catch((error: unknown) => { console.warn(`[wallet] reading the balances failed: ${String(error)}`) })

    const activity = deps.recent(LOG_WINDOW)
      .filter((entry) => entry.accountEntryId === chosen.ref.entryId && entry.accountId === chosen.ref.accountId)
      .slice(0, RECENT)
      .map((entry) => activityOf(entry, deps.now()))
    const accountViews: AccountView[] = accounts.map((account) => ({ ref: refOf(account.ref), label: account.label }))
    const offered = deps.testnets()
    return {
      view: {
        state: 'ready',
        account: { ref: refOf(chosen.ref), label: chosen.label },
        accounts: accountViews,
        rows,
        activity,
        backup: !chosen.backedUp && holdsCoins,
        network,
        ...(offered ? { networks } : {})
      },
      shown: { account: chosen.ref, accounts: accountViews.map((account) => account.ref), network, networks: networks.map((each) => each.id), addresses }
    }
  }

  return {
    build,
    // Recovery phrases are made, imported and backed up in each Account's own page, opened from its row in the Accounts list.
    addressOf (to) {
      if (to === 'send') return 'orivon://wallet/send'
      return to === 'accounts' ? ACCOUNTS_ADDRESS : 'orivon://wallet'
    }
  }
}
