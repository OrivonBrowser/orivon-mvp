// What the wallet popover shows, built from what the wallet holds: the account, its main addresses, what each holds, and the
// last things it signed. Privacy is decided here from the window's runtime before the wallet service is asked, never from the
// popover or from an empty list of accounts, which reads as needing setup.
import type { AccountProvider } from '../../wallet/account.js'
import { MAIN_GROUP_ID, counterOf, groupOf, indexOf } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import type { SigningLogEntry } from '../../wallet/signing-log-entry.js'
import { compatibleAccounts } from '../../wallet/triage.js'
import type { TriageSources } from '../../wallet/triage.js'
import { ago } from '../verifier/status-view.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { BalanceChain, BalanceSnapshot, ChainBalance, WalletBalances, WalletNetwork } from './balances.js'
import { MNEMONIC_ACCOUNT_ID } from './builtins.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import { accountName } from './address-views.js'
import { createDeriver, codesServedBy } from './wallet-addresses.js'
import type { AccountRef, WalletCode } from './wallet-addresses.js'
import { NO_KEYRING_WORDS } from './wallet-health.js'
import type { AccountHealth } from './wallet-health.js'
import { NETWORK_LABELS, PRIVATE_ALLOWED, PRIVATE_HINT, PRIVATE_NOTICE, dollarsOf, formatUnits, shortAddress, shown } from './wallet-popover-view.js'
import type { AccountView, ActivityView, BalanceView, PopoverChain, PopoverView, RowView, WalletTarget } from './wallet-popover-view.js'

const RECENT = 5
const LOG_WINDOW = 100
const NAMES: Readonly<Record<WalletCode, { readonly chain: PopoverChain, readonly name: string }>> = {
  ETH_0_1: { chain: 'ethereum', name: 'Ethereum' },
  BTC_0_1: { chain: 'bitcoin', name: 'Bitcoin' },
  NOSTR_0_1: { chain: 'nostr', name: 'Nostr' }
}
const NETWORKS: readonly WalletNetwork[] = ['mainnet', 'sepolia', 'hoodi']

export interface SummaryDeps {
  /** The runtime of this window is a private session. */
  readonly isPrivate: boolean
  /** Whether any Account has its switch Allow in private windows on, which a private window can only report. */
  readonly allowedInPrivate: () => boolean
  readonly health: () => AccountHealth
  readonly sources: () => Promise<TriageSources>
  readonly accountOf: (entryId: string) => AccountProvider | undefined
  readonly triage: () => TriageState
  readonly balances: Pick<WalletBalances, 'peek' | 'read'>
  /** The newest lines of the signing log first, at most `limit`. */
  readonly recent: (limit: number) => readonly SigningLogEntry[]
  /** Whether the person has Ethereum test networks on (`developer.ethTestnets`). */
  readonly testnets: () => boolean
  /** How the built-in Ethereum light client is: running, starting or syncing, or off. */
  readonly ethNode: () => 'on' | 'starting' | 'off'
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

export const isNetwork = (value: unknown): value is WalletNetwork => typeof value === 'string' && (NETWORKS as readonly string[]).includes(value)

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

const DECIMALS: Readonly<Record<BalanceChain, { readonly decimals: number, readonly places: number, readonly unit: string }>> = {
  ethereum: { decimals: 18, places: 6, unit: 'ETH' },
  bitcoin: { decimals: 8, places: 8, unit: 'BTC' }
}

function nodeLabel (chain: BalanceChain, name: string, level: number | null): string {
  const cleaned = shown(name.replace(/\s*\([^)]*\)\s*$/, ''), 40)
  // A node names itself: one that calls itself verified must not read as the checked answer next to its amount.
  const plain = /verif/i.test(cleaned) ? `Your ${chain === 'ethereum' ? 'Ethereum' : 'Bitcoin'} node` : cleaned
  return level === null ? `${plain}, not rated` : `${plain} L${String(level)}`
}

function balanceView (chain: BalanceChain, balance: ChainBalance, price: string | undefined, deps: Pick<SummaryDeps, 'ethNode'>): BalanceView {
  const syncing = chain === 'ethereum' && deps.ethNode() === 'starting'
  if (balance.state === 'pending') return { state: 'loading', words: syncing ? 'verifying...' : 'reading...' }
  // A read waits a few seconds for the light client and gives up long before it has synced: the row keeps waiting and is read again.
  if (balance.state === 'none') return syncing ? { state: 'loading', words: 'verifying...' } : chain === 'ethereum' && deps.ethNode() === 'off' ? { state: 'node-off' } : { state: 'unavailable' }
  const { decimals, places, unit } = DECIMALS[chain]
  const dollars = price === undefined || balance.units === 0n ? null : dollarsOf(balance.units, decimals, price)
  return {
    state: 'ready',
    amount: formatUnits(balance.units, decimals, places),
    unit,
    ...(dollars === null ? {} : { fiat: `about ${dollars} USD` }),
    badge: balance.badge.kind === 'verified' ? { kind: 'verified' } : { kind: 'node', label: nodeLabel(chain, balance.badge.name, balance.badge.level) }
  }
}

const holdsCoins = (snapshot: BalanceSnapshot): boolean => [snapshot.ethereum, snapshot.bitcoin].some((balance) => balance.state === 'ready' && balance.units > 0n)

export interface WalletSummary {
  /** `reads` false builds from what is known and starts no read: a push after a balance landed. */
  build: (selection: Selection, reads?: boolean) => Promise<Built>
  /** Where a button leads: the wallet page, the page of the shown account for its backup, or the import view. */
  addressOf: (to: WalletTarget, shown: Shown | undefined) => string
}

export function createWalletSummary (deps: SummaryDeps): WalletSummary {
  async function build (selection: Selection, reads = true): Promise<Built> {
    if (deps.isPrivate) return { view: deps.allowedInPrivate() ? { state: 'private', notice: PRIVATE_ALLOWED } : { state: 'private', notice: PRIVATE_NOTICE, hint: PRIVATE_HINT } }

    const sources = await deps.sources()
    const offers = new Map<string, { readonly ref: AccountRef, readonly label: string, readonly backedUp: boolean }>()
    for (const code of ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']) {
      for (const { offer } of compatibleAccounts(sources, code)) {
        const ref = { entryId: offer.entryId, accountId: offer.summary.id }
        if (!offers.has(refOf(ref))) offers.set(refOf(ref), { ref, label: shown(accountName(offer.summary), 60), backedUp: offer.summary.backedUp })
      }
    }
    const accounts = [...offers.values()]
    const chosen = accounts.find((account) => refOf(account.ref) === selection.account) ?? accounts[0]
    if (chosen === undefined) {
      const health = deps.health()
      if (health.status === 'starting') return { view: { state: 'setting-up' } }
      if (health.status === 'needs-setup') return { view: { state: 'needs-setup', keyring: health.reason === NO_KEYRING_WORDS, reason: health.reason } }
      return { view: { state: 'no-account' } }
    }

    const provider = deps.accountOf(chosen.ref.entryId)
    const network: WalletNetwork = isNetwork(selection.network) && (selection.network === 'mainnet' || deps.testnets()) ? selection.network : 'mainnet'
    const triage = deps.triage()
    const derive = provider === undefined ? async (): Promise<string | null> => null : createDeriver(sources, chosen.ref, provider)
    const served = codesServedBy(sources, chosen.ref)

    const rows: RowView[] = []
    const addresses: Partial<Record<PopoverChain, string>> = {}
    for (const code of served) {
      const address = await derive(code, mainIndex(triage, code))
      if (address === null) continue
      const { chain, name } = NAMES[code]
      addresses[chain] = address
      rows.push({ chain, name, address, short: shortAddress(address) })
    }

    const query = { principal: WALLET_PRINCIPAL, accountKey: refOf(chosen.ref), network, triage, derive: async (code: 'ETH_0_1' | 'BTC_0_1', index: number) => await derive(code, index) }
    const snapshot = deps.balances.peek(query)
    const waiting = [snapshot.ethereum, snapshot.bitcoin].some((balance) => balance.state === 'pending')
    // The reads start from here and nowhere else: the popover asks for its view only while it is shown, so the burst is the one the notice describes.
    if (reads && waiting && rows.some((row) => row.chain !== 'nostr')) deps.balances.read(query).catch((error: unknown) => { console.warn(`[wallet] reading the balances failed: ${String(error)}`) })
    const withBalances = rows.map((row): RowView => row.chain === 'nostr'
      ? row
      : { ...row, balance: balanceView(row.chain, snapshot[row.chain], network === 'mainnet' ? snapshot.prices[row.chain] : undefined, deps) })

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
        rows: withBalances,
        activity,
        backup: !chosen.backedUp && holdsCoins(snapshot),
        network,
        ...(offered ? { networks: NETWORKS.map((id) => ({ id, label: NETWORK_LABELS[id] })) } : {})
      },
      shown: { account: chosen.ref, accounts: accountViews.map((account) => account.ref), network, networks: offered ? NETWORKS : ['mainnet'], addresses }
    }
  }

  return {
    build,
    addressOf (to, current) {
      if (to === 'import') return 'orivon://wallet/import'
      if (to === 'send') return 'orivon://wallet/send'
      if (to === 'backup' && current !== undefined && current.account.entryId === MNEMONIC_ACCOUNT_ID) return `orivon://wallet/accounts/${encodeURIComponent(current.account.accountId)}`
      return to === 'backup' ? 'orivon://wallet/accounts' : 'orivon://wallet'
    }
  }
}
