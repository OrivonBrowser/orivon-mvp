// What the router does for a call of a metered function: opens the holder's daily budget before any provider is asked, and says what the
// call used when it is over. The rules are the browser's alone: a provider is never told that a call is metered, and a call counts at its
// bound, which holds its input, unless a provider reported what it used and finished.
import { isOrivonErrorLike } from '../../broker/errors.js'
import { parsePrincipal, type Principal } from '../../broker/policy/principal.js'
import type { RoutedStream, UseBudgets } from '../../broker/use-contracts.js'
import { BUDGET_REASON, type OrivonErrorCode } from '../../contracts/index.js'
import { armDeadline } from '../../standards/call-context.js'
import { callBound, usageReported } from '../../standards/meter.js'
import type { FunctionSpec, MeterSpec } from '../../standards/module-format.js'
import type { AskSpentSite } from './router-types.js'

export interface MeteringOptions {
  /** The browser's budgets, or undefined when nothing has wired them: a metered call is then refused, since nothing could count it. */
  readonly source: UseBudgets | undefined
  readonly meter: MeterSpec
  readonly principal: Principal
  /** The origin that started the chain the call serves, when it is a nested call of an integration: the budget holds a share of it for that origin. */
  readonly root?: string | undefined
  readonly code: string
  readonly group: string
  readonly spec: FunctionSpec
  readonly args: readonly unknown[]
  /** The error for a call that cannot be answered now. */
  readonly unavailable: () => Error
}

/** What a refusal for a spent budget was asked for, kept beside the error so the router can put it to the person without opening the budget again. */
interface Refused {
  readonly principal: Principal
  readonly code: string
  readonly group: string
  readonly root: string | undefined
}

const refusals = new WeakMap<object, Refused>()

/** Whether `error` is the refusal of a spent daily budget, whoever's it is. */
const isBudgetRefusal = (error: unknown): error is object =>
  isOrivonErrorLike(error) && error.code === 'limit' && (error as { platformCode?: unknown }).platformCode === BUDGET_REASON

/** Whether `error` is a refusal `startMetering` made for a spent budget: the one a site's figure may be raised for (`raisedAfterRefusal`). */
export const isMeteredRefusal = (error: unknown): boolean => typeof error === 'object' && error !== null && refusals.has(error)

/** The life of one metered call, told to it by the router as the call goes. */
export interface MeteredCall {
  /** A provider is about to be asked: from here a failure of the call counts at its bound. `overhead` is what that provider adds to every call (`CodeProvider.meterOverhead`). */
  begin (overhead?: number): void
  /** The call is over for its asker with nothing left to count it: what it held of the budget is let go. */
  release (): void
  /** The provider spent nothing: it answered `unavailable`, or refused the call or reached a limit before its first item. */
  unspent (): void
  /** The call ended with this value (a stream's final value): it counts as the provider reported, else at its bound. */
  value (final: unknown): void
  /** The call failed: it counts at its bound if a provider was asked and may have spent. */
  failed (): void
  /** Counts a stream as it is read: by its final value, and at the bound when it fails, is cancelled or is left unread to its end. `head` is the first step, already read. */
  stream (inner: RoutedStream, head: IteratorResult<unknown, unknown>): RoutedStream
}

/**
 * A provider that refused a call, or reached a limit of its own, spent nothing of the caller's budget when it did so before its first item;
 * after one, a stream counts itself and this changes nothing. Gives back `code`, what the provider's failure is to the router.
 */
export function unspentIfRefused (metered: MeteredCall | null, code: OrivonErrorCode): OrivonErrorCode {
  if (code === 'invalid' || code === 'limit') metered?.unspent()
  return code
}

/** Whether a holder of a grant can have a budget: a site, an integration or an extension. The browser's own principals hold none. */
const holdsBudget = (principal: Principal): boolean => {
  const kind = parsePrincipal(principal)?.kind
  return kind === 'site' || kind === 'integration' || kind === 'extension'
}

/**
 * Opens the budget for a call of `meter`'s group, or returns null for a caller that holds none. Throws `limit` with the reason `budget`
 * when today's total has reached the budget, `denied` for a holder without the grant, and `unavailable` when no budgets are wired.
 */
export function startMetering (options: MeteringOptions): MeteredCall | null {
  const { source, meter, principal, root, code, group, spec, args } = options
  if (!holdsBudget(principal)) return null
  if (source === undefined) throw options.unavailable()
  let ticket: ReturnType<UseBudgets['open']>
  try {
    ticket = source.open(principal, code, group, root)
  } catch (error) {
    if (isBudgetRefusal(error)) refusals.set(error, { principal, code, group, root })
    throw error
  }
  const bound = callBound(meter, spec, args)
  let overhead = 0
  let streamed = 0
  let pending = false
  let settled = false
  const settle = (amount: number): void => {
    pending = false
    if (settled) return
    settled = true
    ticket.count(amount)
  }
  /** A call that no report ends counts the most it could have used, and never less than the total a usage item of the stream gave. */
  const atMost = (): number => Math.min(Number.MAX_SAFE_INTEGER, Math.max(bound + overhead, streamed))
  const reported = (final: unknown): number => usageReported(meter, final) ?? atMost()
  const total = (item: unknown): void => { streamed = Math.max(streamed, usageReported(meter, item) ?? 0) }
  return {
    begin (added = 0) {
      pending = true
      overhead = added
      ticket.hold(atMost())
    },
    unspent () {
      pending = false
      ticket.release()
    },
    release () { ticket.release() },
    value (final) { settle(reported(final)) },
    failed () { if (pending) settle(atMost()) },
    stream (inner, head) {
      if (head.done === true) settle(reported(head.value))
      else total(head.value)
      return {
        async next () {
          try {
            const step = await inner.next()
            if (step.done === true) settle(reported(step.value))
            else total(step.value)
            return step
          } catch (error) {
            settle(atMost())
            throw error
          }
        },
        cancel () {
          settle(atMost())
          inner.cancel()
        }
      }
    }
  }
}

/**
 * How long before its deadline a call that waits for the person stops waiting. The transport ends the call itself at the deadline and answers `timeout`; the
 * refusal `limit` with the reason `budget` that the contract promises pages must reach it first, so the wait ends this much earlier.
 */
export const ASK_MARGIN_MS = 250

/** What the router needs to put a refused call to the person: the budgets it reads the spent figure from, the asker, and the clock. Each is read at the call. */
export interface AskingOptions {
  readonly budgets?: (() => UseBudgets | undefined) | undefined
  readonly askSpent?: (() => AskSpentSite | undefined) | undefined
  readonly now: () => number
}

/**
 * Puts the refusal `error` to the person when it was a site's figure that was spent: true when they raised it, so the call may be admitted again, and
 * false for every other end (kept, closed, the call no longer waiting) and for a refusal that is not a site's. An integration's own budget, an extension's
 * and a call with no tab are refused with no question.
 */
export async function raisedAfterRefusal (error: unknown, source: UseBudgets | undefined, ask: AskSpentSite, sender: number | undefined, signal: AbortSignal): Promise<boolean> {
  const refused = typeof error === 'object' && error !== null ? refusals.get(error) : undefined
  if (refused === undefined || source === undefined || sender === undefined) return false
  const spent = source.spent(refused.principal, refused.code, refused.group, refused.root)
  const raised = spent !== undefined && await ask({ spent, caller: refused.principal, sender, signal })
  // The call goes on, so it is not one that was refused.
  if (raised) source.unrefuse(refused.principal, refused.code, refused.group)
  return raised
}

/**
 * What a call does when `admit` refused it: a refusal for a figure a site has spent waits for the person, until its asker leaves or `ASK_MARGIN_MS` before
 * its deadline (never, for a call with no deadline), and the call is admitted again, with everything checked afresh, when they raised the figure. Any other refusal, and every other end of the
 * wait, throws the refusal as it was. Only a metered refusal gets here, so the path of every other call has no wait in it.
 */
export async function admittedAfterAsking<T> (refusal: unknown, again: () => T, how: AskingOptions, call: { readonly deadlineAt: number, readonly sender?: number | undefined }, abandoned: AbortSignal): Promise<T> {
  const ask = how.askSpent?.()
  if (ask === undefined || !isMeteredRefusal(refusal)) throw refusal
  // A call with no room left for an answer is refused as it is, with nothing drawn for the person to miss.
  const waitMs = call.deadlineAt - how.now() - ASK_MARGIN_MS
  if (waitMs <= 0) throw refusal
  const ending = new AbortController()
  const stop = (): void => { ending.abort() }
  // A call with no deadline has no moment to stop waiting at: the person's answer, or its asker leaving, ends the question.
  const timer = armDeadline(call.deadlineAt, how.now() + ASK_MARGIN_MS, stop)
  abandoned.addEventListener('abort', stop, { once: true })
  let raised = false
  try {
    raised = await raisedAfterRefusal(refusal, how.budgets?.(), ask, call.sender, ending.signal)
  } finally {
    clearTimeout(timer)
    abandoned.removeEventListener('abort', stop)
  }
  if (!raised) throw refusal
  return again()
}
