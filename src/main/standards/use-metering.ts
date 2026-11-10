// What the router does for a call of a metered function: opens the holder's daily budget before any provider is asked, and says what the
// call used when it is over. The rules are the browser's alone: a provider is never told that a call is metered, and a call counts at its
// bound, which holds its input, unless a provider reported what it used and finished.
import { parsePrincipal, type Principal } from '../../broker/policy/principal.js'
import type { RoutedStream, UseBudgets } from '../../broker/use-contracts.js'
import { callBound, usageReported } from '../../standards/meter.js'
import type { FunctionSpec, MeterSpec } from '../../standards/module-format.js'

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

/** The life of one metered call, told to it by the router as the call goes. */
export interface MeteredCall {
  /** A provider is about to be asked: from here a failure of the call counts at its bound. `overhead` is what that provider adds to every call (`CodeProvider.meterOverhead`). */
  begin (overhead?: number): void
  /** The provider answered `unavailable`, so it spent nothing and the router goes on to the next. */
  unspent (): void
  /** The call ended with this value (a stream's final value): it counts as the provider reported, else at its bound. */
  value (final: unknown): void
  /** The call failed: it counts at its bound if a provider was asked and did not answer `unavailable`. */
  failed (): void
  /** Counts a stream as it is read: by its final value, and at the bound when it fails, is cancelled or is left unread to its end. `head` is the first step, already read. */
  stream (inner: RoutedStream, head: IteratorResult<unknown, unknown>): RoutedStream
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
  const ticket = source.open(principal, code, group, root)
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
    },
    unspent () { pending = false },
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
