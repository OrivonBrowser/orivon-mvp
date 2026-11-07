// Which payment a step of an executor is for, so that a line the executor writes to the log can name the payment by its id. The log is sent in a report, and the
// number of a send or a swap (`log-labels.ts`) restarts at every launch: the payment's id is what ties a line to a payment and one launch's lines to another's.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { LegExecutor } from './executor.js'

const running = new AsyncLocalStorage<string>()

/** The id of the payment whose step is running, or undefined outside one. */
export const currentPayment = (): string | undefined => running.getStore()

/** A line for the report: `words` about a payment, named by its id when it is known. */
export const paymentLine = (id: string | undefined, words: string): string => id === undefined ? `[payments] ${words}` : `[payments] payment ${id}: ${words}`

/**
 * The executor with every call it answers made as a step of payment `id`: a line it writes through `paymentLine(currentPayment(), ...)` in that call names the payment.
 * Nothing else about the executor changes.
 */
export function forPayment (executor: LegExecutor, id: string): LegExecutor {
  const within = <A extends unknown[], R>(call: (...args: A) => R) => (...args: A): R => running.run(id, () => call.apply(executor, args))
  return {
    ...executor,
    start: within(executor.start),
    advance: within(executor.advance),
    adopt: within(executor.adopt),
    ...(executor.release === undefined ? {} : { release: within(executor.release) }),
    ...(executor.watch === undefined ? {} : { watch: within(executor.watch) }),
    ...(executor.abandon === undefined ? {} : { abandon: within(executor.abandon) }),
    ...(executor.refund === undefined ? {} : { refund: within(executor.refund) })
  }
}
