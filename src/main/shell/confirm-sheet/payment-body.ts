// What the body of a payment sheet is, as data, and what its page may say back. The rows, the rule line and the words of every leg are
// written by main from routes main holds; the page draws them and names a row by the id main sent. Types and the strict reading of a
// command only: the cleaning of the strings is `confirm-spec.ts`'s, and who decides what a command means is the code that owns the routes.
import type { RiskLevel } from '../../consent/risk-scale.js'
import type { OperationScore } from './confirm-spec.js'

/** The most routes and the most legs of a route a sheet draws; the planner's own caps are the same. */
export const MAX_PAYMENT_ROUTES = 20
export const MAX_PAYMENT_LEGS = 3
/** The most sentences about earlier payments a sheet draws: the payments it names and the line that counts the rest. */
export const MAX_EARLIER_LINES = 4

/** The most characters of one sentence about an earlier payment the sheet keeps: the longest the payments module writes fits, whatever the site, amount and payee. */
export const MAX_EARLIER_LENGTH = 480

/** One step of a route, in the shell's words. `providerSays` is the facilitator's own sentence and is drawn as the request's, never as the shell's. */
export interface PaymentLegView {
  /** `swap (Uniswap)`. */
  readonly what: string
  /** `L4`, or `not rated`. */
  readonly score: string
  /** Who holds the funds while the step runs. */
  readonly custody: string
  /** The time lock, when the step has one. */
  readonly lock: string | undefined
  /** Who can stop the step. */
  readonly stoppers: string
  /** What happens if it stops, from what the shell knows of the step. */
  readonly ifItStops: string
  readonly providerSays: string | undefined
  /** What the step takes in and gives out, each in its own coin. */
  readonly amounts?: string
}

export interface PaymentRouteView {
  /** The planner's id for the route: the only thing the page may name. */
  readonly id: string
  /** Its place in the list, from 1. */
  readonly number: number
  /** The Account that pays, when known. */
  readonly account: string | undefined
  /** `USDC (Ethereum)`, or `ETH (Ethereum) -> USDC (Uniswap)`. */
  readonly path: string
  /** The accept's address, shortened. */
  readonly to: string
  /** The same address in full, for Details. */
  readonly toFull: string
  /** The weakest leg's score: `L4`, or `not rated`. */
  readonly score: string
  readonly fee: string
  readonly time: string
  /** Set on a row dimmed because it breaks a rule that has not been set aside: `breaks your rule: never custodial`. */
  readonly broken: string | undefined
  readonly legs: readonly PaymentLegView[]
}

export interface PaymentBody {
  readonly kind: 'payment'
  /** `25.00 USD`. */
  readonly amount: string
  /** `Your rule: Ethereum payments never custodial`, for the rules of the kinds of funds the rows spend. */
  readonly rule: string | undefined
  readonly routes: readonly PaymentRouteView[]
  /** The row the accepting button pays. Absent when no row can be paid. */
  readonly selected: string | undefined
  /** `No route meets your rules.`, or why nothing can be paid. */
  readonly notice: string | undefined
  /** Whether `Pay without the rule this once` is offered. */
  readonly canWaive: boolean
  /** The rules were set aside for this payment: said on the sheet, and the accepting button asks for two presses. */
  readonly waived: boolean
  /** Which rules were set aside, as the person set them (`never custodial, fee at most 2.00`); undefined when none were. */
  readonly setAside?: string | undefined
  /**
   * What the shell knows of earlier payments the network has not shown, in its own words: the ones to the same payee or for the same site, and the ones the selected route
   * is built on. Empty when there are none; when there are some, the accepting button asks for two presses.
   */
  readonly earlier: readonly string[]
}

/** What a sheet shows of a payment that changes while it is up: the body, the accepting button's word, the risk and the score of the row selected. */
export interface PaymentFrame {
  readonly body: PaymentBody
  readonly confirmLabel: string
  readonly risk: RiskLevel
  readonly operationScore: OperationScore
}

/**
 * What the sheet asks of the code that owns the routes. Every answer is main's: the page names a row by an id main sent, and a press of
 * the accepting button is believed only for the row main has selected and has not dimmed.
 */
export interface PaymentControl {
  readonly frame: () => PaymentFrame
  /** Another row. True when main moved the selection (it refuses an id it did not send, and a dimmed row). */
  readonly select: (route: string) => boolean
  /** `Pay without the rule this once`. True when the rows changed. */
  readonly waive: () => boolean
  /** Whether a press of the accepting button for this row may answer: the row is listed, selected and not dimmed. */
  readonly payable: (route: string) => boolean
  /** The accepting button answered for this row. */
  readonly pay: (route: string) => void
}

export type PaymentCommand =
  | { readonly kind: 'select', readonly id: string, readonly route: string }
  | { readonly kind: 'waive', readonly id: string }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** `{ type: 'select', id, route }` and `{ type: 'waive', id }`, nothing else. */
export function paymentCommandOf (command: unknown): PaymentCommand | undefined {
  if (!isRecord(command)) return undefined
  const keys = Object.keys(command).length
  const { type, id, route } = command
  if (typeof id !== 'string') return undefined
  if (type === 'select' && keys === 3 && typeof route === 'string') return { kind: 'select', id, route }
  if (type === 'waive' && keys === 2) return { kind: 'waive', id }
  return undefined
}

/** `{ type: 'press', id, button: 'confirm', route }`: the accepting button of a payment sheet names the row it pays. */
export function paymentPressOf (command: unknown): { readonly id: string, readonly route: string } | undefined {
  if (!isRecord(command) || Object.keys(command).length !== 4) return undefined
  const { type, id, button, route } = command
  return type === 'press' && button === 'confirm' && typeof id === 'string' && typeof route === 'string' ? { id, route } : undefined
}
