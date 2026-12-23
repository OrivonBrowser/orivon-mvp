// What the wallet popover is sent, and the words and numbers it is made of. Plain data: the popover draws it and decides
// nothing. Pure: no Electron, no clock, no read.
import { drawnLine } from '../../standards/decoders/hidden-characters.js'

/** A coin's row, named by its code's title in lower case. */
export type PopoverChain = string

/** `mainnet`, or the network the assets of a test network name after their `@`. */
export type WalletNetwork = string

export type BalanceView =
  | {
    readonly state: 'ready'
    readonly amount: string
    readonly unit: string
    /** `about 1,534.20 USD`; absent on a test network and while no price is known. */
    readonly fiat?: string
    readonly badge: { readonly kind: 'verified' } | { readonly kind: 'node', readonly label: string }
  }
  /** `verifying...` while the light client syncs, `reading...` otherwise. */
  | { readonly state: 'loading', readonly words: string }
  /** The Ethereum node is off and no other answers: the row links to Settings. */
  | { readonly state: 'node-off' }
  | { readonly state: 'unavailable' }

export interface RowView {
  readonly chain: PopoverChain
  readonly name: string
  readonly address: string
  readonly short: string
  /** A code with no asset has none. */
  readonly balance?: BalanceView
}

export interface ActivityView {
  readonly text: string
  readonly site: string
  readonly ago: string
  readonly outcome: 'Signed' | 'Rejected' | 'Failed'
}

export interface AccountView {
  /** The row id the popover names an account by; main looks the account up from it. */
  readonly ref: string
  readonly label: string
}

export interface NetworkOption {
  readonly id: WalletNetwork
  /** What the switcher says. */
  readonly label: string
  /** The same with the coin whose network it is, for the pointer's tip. */
  readonly title: string
}

/** Where `Open wallet` and the buttons beside it lead: the wallet page, the Accounts list of the Integrations page (where an Account is set up and backed up) or the Send view; main builds the address from its own state. */
export type WalletTarget = 'wallet' | 'accounts' | 'send'

export const PRIVATE_NOTICE = 'The Orivon wallet is not available in a private window.'
export const PRIVATE_HINT = 'To use your account here, turn on Allow in private windows for it on the Integrations page, in a normal window.'

/** What a private window says when an Account is allowed there: the account signs, and only a normal window lists its addresses and balances. */
export const PRIVATE_ALLOWED = 'Your account works on sites in this window. Open a normal window to see its addresses and balances.'

/** The mark of a leg of a payment in progress; the panel draws one icon for each. */
export type PaymentLegIcon = 'waiting' | 'asking' | 'asking-parked' | 'sending' | 'confirming' | 'done' | 'failed' | 'refund' | 'refunded'

export interface PaymentLegView {
  readonly icon: PaymentLegIcon
  readonly text: string
}

/** What a button of one payment asks main to do: ask the signature again, take a finished payment off the list, stop waiting for a transaction a site sent from its address, or set aside a file this version does not read (two presses, counted by main). */
export type PaymentAction = 'ask-again' | 'dismiss' | 'let-go' | 'set-aside'

export interface PaymentItemView {
  /** The row id the panel names a payment by; main looks the payment up from it. */
  readonly id: string
  readonly title: string
  readonly status: 'active' | 'waiting' | 'stopped' | 'done'
  readonly legs: readonly PaymentLegView[]
  readonly now: string
  readonly ifItStops: string
  readonly actions: readonly PaymentAction[]
  /** Set by main on a `set-aside` row after its first press: the next press, soon enough, does it. */
  readonly armed?: true
  /** Set when Dismiss drops something that guards against paying twice, or a watch that takes coins back: the panel asks for a second press and says this between the presses. */
  readonly dismissRisk?: string
  /** Set by main while the first press of Dismiss waits for its second: the panel shows the risk and "Press again to dismiss". It holds no state of its own. */
  readonly dismissArmed?: true
}

export interface PaymentsView {
  readonly items: readonly PaymentItemView[]
  /** Payments still running or waiting for the person: the number on the badge. The popover's line counts every item, so a stopped payment waiting for Dismiss stays reachable. */
  readonly active: number
}

/** How a series of transactions a site asked for stands: the record's own state. */
export type SeriesStatus = 'sending' | 'stopping' | 'done' | 'failed' | 'cancelled'

/** What a button of one series asks main to do: stop sending it. Offered only while it is being sent. */
export type SeriesAction = 'stop'

export interface SeriesItemView {
  /** The id the panel names a series by, which is the record's: main looks the series up from it and honours a Stop only for one the view offered it for. */
  readonly id: string
  /** The site the series works for, as its address: the browser's own reading of where it came from, never a word the site wrote. */
  readonly site: string
  readonly status: SeriesStatus
  /** How it stands or how it ended, in the browser's words. */
  readonly now: string
  /** What came of the rest and what it cost; empty when there is nothing more to say. */
  readonly then: string
  readonly actions: readonly SeriesAction[]
}

export interface SeriesView {
  readonly items: readonly SeriesItemView[]
  /** Series being sent or stopping: the ones that are not over. */
  readonly active: number
  /** Series kept but not drawn, the oldest ones. */
  readonly hidden: number
}

export type PopoverView =
  | { readonly state: 'private', readonly notice: string, readonly hint?: string }
  | { readonly state: 'setting-up' }
  | { readonly state: 'no-account' }
  | {
    readonly state: 'ready'
    readonly account: AccountView
    /** Every account that serves a wallet code; the switcher shows when there are several. */
    readonly accounts: readonly AccountView[]
    readonly rows: readonly RowView[]
    readonly activity: readonly ActivityView[]
    /** The account is not backed up and holds coins. */
    readonly backup: boolean
    readonly network: WalletNetwork
    /** Set only while the person has test networks on. */
    readonly networks?: readonly NetworkOption[]
    /** The "Payments in progress (n)" line: absent while there is nothing to show. */
    readonly payments?: { readonly count: number }
    /** The "Transactions in a row" line: absent while no series is kept. `active` counts those still being sent. */
    readonly series?: { readonly count: number, readonly active: number }
  }
  /** The payments in progress, opened from the line above. */
  | { readonly state: 'payments', readonly payments: PaymentsView }
  /** The series of transactions sites are sending, opened from the line above. */
  | { readonly state: 'series', readonly series: SeriesView }

/** Whole units of a smallest-unit amount, cut (never rounded up) to `places` decimals with the zeros after the point dropped. */
export function formatUnits (units: bigint, decimals: number, places: number): string {
  const scale = 10n ** BigInt(decimals)
  const whole = units / scale
  const fraction = (units % scale).toString().padStart(decimals, '0').slice(0, places).replace(/0+$/, '')
  return fraction === '' ? whole.toString() : `${whole.toString()}.${fraction}`
}

const grouped = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** `1,534.20` for an amount in a coin's smallest unit and a price in dollars for one whole coin; null when the price is not a decimal number. */
export function dollarsOf (units: bigint, decimals: number, price: string): string | null {
  const match = /^(\d{1,12})(?:\.(\d{1,18}))?$/.exec(price)
  if (match === null) return null
  const fraction = match[2] ?? ''
  const scaled = BigInt(`${match[1] as string}${fraction}`)
  // units / 10^decimals * scaled / 10^fraction, in cents, cut.
  const cents = (units * scaled * 100n) / (10n ** BigInt(decimals + fraction.length))
  const digits = cents.toString().padStart(3, '0')
  return `${grouped(digits.slice(0, -2))}.${digits.slice(-2)}`
}

/** `0x9f3c..a201`: the first six and the last four, enough to tell addresses apart and to see that a copy is the one shown. */
export function shortAddress (address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}..${address.slice(-4)}`
}

/** Text a provider or a site wrote, as the popover may show it: one line, bounded, a character that draws as nothing or as a blank spelled `\u{...}`. */
export function shown (text: string, max: number): string {
  return drawnLine(text, max)
}
