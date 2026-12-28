// The chain of a name: the rows of its group in the person's order, asked until one ends it. A failure ends the chain, whichever row failed, and so does
// a nothing the row could not prove: a name never falls to a row below one that failed, and never to the engine behind one that lied. Pure: a row asks for itself.

import type { NameOutcome, NameStop } from '../name-outcome.js'
import type { NameRowState } from '../name-router.js'
import { lineOf } from '../resolution/progress.js'
import type { StepReport } from '../resolution/progress.js'
import type { ResolveOptions } from '../resolution/providers.js'
import { closedNamespaceWords } from '../closed-namespace.js'
import { ResolutionError, installedResolverTitle } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'

/**
 * What one row said of a name. `unproven`: nothing was found by the word of a source that proves nothing, so no other row may take the name; `failure` is what it said, when it said something.
 * `provedBy` of addresses: the handles main gave the providers the resolver's own reads went through (records carry them in their provenance).
 */
export type RowAnswer =
  | { readonly kind: 'records', readonly records: readonly NameRecord[], readonly answeredBy: string }
  | { readonly kind: 'addresses', readonly addresses: readonly string[], readonly answeredBy: string, readonly provedBy?: readonly string[] }
  | { readonly kind: 'nothing', readonly unproven?: true, readonly failure?: ResolutionError }

/** Asks one row for a name. Throws a `ResolutionError`: `not-found` is a nothing, any other failure ends the chain. */
export type AskRow = (name: string, signal: AbortSignal, report: StepReport | undefined, options: ResolveOptions | undefined) => Promise<RowAnswer>

/**
 * A row as the chain walks it. `own`: the host's own resolvers answer the row (its lines are Orivon's, so they are not headed by a name). `handle`: the name main
 * gave the row, which a chain that ends in its records says it ended in; absent for the host's own resolvers asked with no row of the group.
 */
export type ChainRow =
  | { readonly kind: 'integration', readonly state: NameRowState, readonly name: string, readonly ask: AskRow, readonly own?: true, readonly handle?: string, readonly standIn?: true }
  | { readonly kind: 'engine', readonly state: 'on' | 'off', readonly closed?: string, readonly waits?: true }

/** Where a chain ended. `stop` carries the error a page is made from. `row`: the handle of the row whose records ended it. */
export type ChainEnd =
  | { readonly kind: 'records', readonly records: readonly NameRecord[], readonly answeredBy: string, readonly row?: string }
  | { readonly kind: 'addresses', readonly addresses: readonly string[], readonly answeredBy: string, readonly provedBy?: readonly string[] }
  | { readonly kind: 'engine' }
  | { readonly kind: 'stop', readonly reason: NameStop, readonly error: ResolutionError }

export interface ChainRequest {
  readonly signal: AbortSignal
  readonly report?: StepReport
  readonly options?: ResolveOptions
}

const STOP_WORDS: Readonly<Record<'stopped' | 'revoked', (who: string, name: string) => string>> = {
  stopped: (who, name) => `Your name resolver ${who} is waiting for your answer in Integrations, so ${name} cannot be looked up until you give it.`,
  revoked: (who, name) => `Your name resolver ${who} is on the revocation list and is not asked, so ${name} cannot be looked up. Turn it off or put another name resolver above it in Integrations.`
}

/** A failure that is not a `ResolutionError` is a bug, and a bug is not an answer: it reads as "could not answer". */
function failureOf (error: unknown): ResolutionError {
  return error instanceof ResolutionError ? error : new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
}

/**
 * Each line a row says, headed by the row's name, written here and cut with the line to one line of the screen, so a row cannot word a line as another's
 * and a line it says after the next was asked still reads as its own.
 */
function headedBy (name: string, report: StepReport): StepReport {
  return (detail, fraction) => {
    const line = lineOf(`${name}: ${typeof detail === 'string' ? detail : ''}`)
    if (line !== undefined) report(line, fraction)
  }
}

function stopOf (error: ResolutionError, reason: NameStop = error.failure): ChainEnd {
  return { kind: 'stop', reason, error }
}

/** Why the group is closed, when its engine row says so (a name resolver the build lists for the namespace is not added yet). */
function closedWhyOf (rows: readonly ChainRow[]): string | undefined {
  for (const row of rows) if (row.kind === 'engine' && row.closed !== undefined) return row.closed
  return undefined
}

/** The end of a name under a closed namespace: not "nothing found", since no row was asked, but that the resolver for the namespace is not added yet. */
function closedStop (name: string, why: string): ChainEnd {
  const words = closedNamespaceWords(name, why)
  return stopOf(new ResolutionError('unavailable', words, false, words))
}

/** The rows that end the chain on a page of their own, or that are asked: the rows up to and including the first that is stopped or revoked, and none after the engine. */
function reachable (rows: readonly ChainRow[]): readonly ChainRow[] {
  const reached: ChainRow[] = []
  for (const row of rows) {
    if (row.state === 'off') continue
    if (row.kind === 'engine') break
    reached.push(row)
    if (row.state !== 'on') break
  }
  return reached
}

/** Whether any row is asked, or ends the chain with a page about it: false when every integration row is off. */
export const isChainAvailable = (rows: readonly ChainRow[]): boolean => reachable(rows).length > 0

/** Why the group's names are held while no row of it is available, when the cause is that a name resolver the build lists for the namespace is not added yet. */
export const chainClosedWhy = (rows: readonly ChainRow[]): string | undefined => isChainAvailable(rows) ? undefined : closedWhyOf(rows)

/**
 * Whether the group's names wait: no row is available, and its closed engine row says an install for the namespace is under way. A name then waits for the rows to change
 * (`name-chains.ts`) and is asked of them once one is available; with nothing to wait for, a name under the group is refused at once, in the words of `chainClosedWhy`.
 */
export const chainWaits = (rows: readonly ChainRow[]): boolean => !isChainAvailable(rows) && rows.some((row) => row.kind === 'engine' && row.closed !== undefined && row.waits === true)

/**
 * What the loading screen calls the step that walks the rows: each row that is asked by its name, consecutive installed ones by one name (the kind, when
 * there are several), joined in the order they are asked.
 */
export function chainTitle (rows: readonly ChainRow[]): string {
  const titles: string[] = []
  let installed: string[] = []
  const flush = (): void => {
    if (installed.length > 0) titles.push(installed.length === 1 ? installedResolverTitle(installed[0] ?? '') : 'Name resolver')
    installed = []
  }
  for (const row of reachable(rows)) {
    if (row.kind !== 'integration') continue
    if (row.own === true) {
      flush()
      titles.push(row.name)
    } else installed.push(row.name)
  }
  flush()
  return titles.length === 0 ? 'Name resolver' : titles.join(', then ')
}

/**
 * Walks `rows` for `name` until one ends the chain. Throws only when `request.signal` is aborted: the giving up of a load is not a failure of a row. When no row
 * has a record, the chain ends in the words of the last row that proved there is none.
 */
export async function walkChain (rows: readonly ChainRow[], name: string, { signal, report, options }: ChainRequest): Promise<ChainEnd> {
  const asking = reachable(rows).filter((row) => row.kind === 'integration' && row.state === 'on').length
  let asked = 0
  let reason: ResolutionError | undefined
  const closed = closedWhyOf(rows)
  for (const row of rows) {
    signal.throwIfAborted()
    if (row.state === 'off') continue
    if (row.kind === 'engine') return { kind: 'engine' }
    if (row.state !== 'on') {
      const words = STOP_WORDS[row.state](row.name, name)
      return stopOf(new ResolutionError('unavailable', words, false, words), row.state)
    }
    // A line of the row asked before is not this row's: its own line replaces it before it says one, and with several rows each line says whose it is.
    let said = report
    if (report !== undefined && (asked > 0 || (asking > 1 && row.own !== true))) report(lineOf(`Asking ${row.name}`) ?? 'Asking')
    if (report !== undefined && asking > 1 && row.own !== true) said = headedBy(row.name, report)
    asked++
    try {
      const answer = await row.ask(name, signal, said, options)
      if (answer.kind === 'records') return { kind: 'records', records: answer.records, answeredBy: answer.answeredBy, ...(row.handle === undefined ? {} : { row: row.handle }) }
      if (answer.kind === 'addresses') return { kind: 'addresses', addresses: answer.addresses, answeredBy: answer.answeredBy, ...(answer.provedBy === undefined ? {} : { provedBy: answer.provedBy }) }
      if (answer.unproven === true) return stopOf(answer.failure ?? new ResolutionError('not-found', `${row.name} found nothing, and does not prove its answers`), 'not-found')
      reason = answer.failure ?? reason
    } catch (error) {
      if (signal.aborted) throw error
      const failure = failureOf(error)
      if (failure.failure !== 'not-found') return stopOf(failure)
      reason = failure
    }
  }
  if (reason !== undefined) return stopOf(reason)
  return closed === undefined ? stopOf(new ResolutionError('not-found', 'no usable record')) : closedStop(name, closed)
}

/** What a front is told of where a chain ended: never a record, only the kind of answer and, for a stop, the reason. */
export function outcomeOf (end: ChainEnd): NameOutcome {
  switch (end.kind) {
    case 'records': return { kind: 'content' }
    case 'addresses': return { kind: 'address', addresses: end.addresses, ...(end.provedBy === undefined ? {} : { provedBy: end.provedBy }) }
    case 'engine': return { kind: 'engine' }
    case 'stop': return { kind: 'stop', reason: end.reason }
  }
}
