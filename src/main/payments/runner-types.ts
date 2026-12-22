// What the runner is given and what it offers: the contract of `createPaymentRunner`.
import type { LegCarry } from './carried-legs.js'
import type { Facilitator } from '../../payments/facilitator.js'
import type { PaymentRules, RuleContext } from '../../payments/rules.js'
import type { PaymentsView } from '../wallet/wallet-popover-view.js'
import type { ConfirmedPayment } from './confirmed-payment.js'
import type { LegExecutor } from './executors/executor.js'
import type { NonceLedger } from './executors/nonce-ledger.js'
import type { StoredPayment } from './in-progress-model.js'
import type { StoreProblem } from './kept-file.js'
import type { PendingPayment, Problem } from './runner-problems.js'
import type { BoltzSwapStore } from './swap-store.js'

/** An integration a payment needs and cannot reach: the site it is added from, and whether it is only turned off. */
export interface AwayIntegration {
  readonly site: string
  readonly off: boolean
}

export type BeginResult =
  | { readonly ok: true, readonly id: string, readonly outcome: Promise<'paid' | 'failed'>, /** The transaction id of the last leg once the payment ended, for the receipt a page reads; undefined when it did not end paid. */ readonly txid: Promise<string | undefined>, /** The preimage the last leg ended with when it paid a Lightning invoice, for the receipt of that payment; undefined otherwise. */ readonly preimage: Promise<string | undefined> }
  | { readonly ok: false, readonly reason: 'private' | 'busy' | 'full' | 'not-confirmed' | 'invalid' | 'no-executor' | 'unwritable', /** With `busy`: the file is full of payments that each keep a send or a swap that is still read, and none can be dropped. */ readonly kept?: true }

export interface RunnerDeps {
  /** `<userData>/payments`; left out, nothing is kept. */
  readonly dir?: string
  readonly privateSession: boolean
  readonly executorFor: (facilitatorId: string) => LegExecutor | undefined
  readonly knownExecutors: ReadonlySet<string>
  /** The payment services of earlier versions that packets took over (`InProgressStoreOptions.carries`). */
  readonly carries?: readonly LegCarry[]
  readonly facilitatorFor: (facilitatorId: string, origin: string) => Facilitator | undefined
  /** The integration a facilitator's row came from, when that integration is off or gone; undefined while its page can be asked, and for a row of the browser's own. */
  readonly awayOf?: (facilitatorId: string) => AwayIntegration | undefined
  readonly rules: () => PaymentRules
  readonly ruleContext: (unit: StoredPayment['unit']) => RuleContext
  /** Whether the tab with this web contents id is alive and its page is still on `origin`. */
  readonly tabIsLive: (sender: number, origin: string) => boolean
  readonly now: () => number
  readonly delay: (ms: number, signal: AbortSignal) => Promise<void>
  /** What the nonce ledger the executors share knows of the transactions that hold an address, and the person's word to let one go; left out, nothing is known of them. */
  readonly holds?: Pick<NonceLedger, 'holdOn' | 'letGo'>
  readonly pollMs?: number
  /** The ids of the Bitcoin transactions the ledger of sends holds. */
  readonly heldSends?: () => ReadonlySet<string>
  /** Calls `fire` after `ms` and returns what cancels it; left out, a timer. */
  readonly after?: (ms: number, fire: () => void) => () => void
  readonly log?: (message: string) => void
  /** Told what a report is to say about the files the runner keeps: that one is left as it is, is full, or holds records this version does not read. */
  readonly noteProblem?: (problem: StoreProblem) => void
  /** The file of Lightning swaps, which a Boltz leg needs to go on or to be refunded: why it cannot be read now (undefined when it can), and how many records it keeps unread. */
  readonly swapsFile?: SwapsFile
}

/** What the runner asks of the file of Lightning swaps: why it cannot be read, how many records it keeps unread, and the copies of it set aside. */
export type SwapsFile = Pick<BoltzSwapStore, 'blocked' | 'kept' | 'aside'> & Partial<Pick<BoltzSwapStore, 'canSetAside' | 'setAside'>>

export interface PaymentRunner {
  begin: (payment: ConfirmedPayment) => BeginResult
  /** At launch, once a window exists: takes up what the file holds. */
  resume: () => void
  view: () => PaymentsView
  askAgain: (id: string) => boolean
  dismiss: (id: string) => boolean
  /** The person's word to stop waiting for a transaction a site sent from the address that held a payment back: the first press shows what it does, the second lets the hold go. */
  letGo: (id: string) => boolean
  /** The person's choice to set aside the file of payments in progress (`payments-file`) or the file of Lightning swaps (`swaps-file`) that this version does not read. True when it was moved. */
  setAside: (id: string) => boolean
  problems: () => readonly Problem[]
  /** The payments whose Bitcoin transaction the network has not shown and the ledger of sends holds, for the payment sheet to name. */
  pending: () => readonly PendingPayment[]
  onChange: (listener: () => void) => () => void
  /** Settles when no payment has anything to do until the person or the clock moves. For tests. */
  settled: () => Promise<void>
  stop: () => void
}
