// What the wallet page's Activity view shows of the signing log: a page of lines, newest first, in the words a person reads, and the
// callers that have a line, for the filter. The log keeps no payload and no text, so there is none to show: what the person
// confirmed is the headline the sheet drew, after the name of the Crypto that wrote it when it is a Crypto's.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { SigningLogEntry } from '../../wallet/signing-log-entry.js'
import { accountName } from './address-views.js'
import type { SigningLog } from './signing-log.js'
import type { WalletService } from './wallet-service.js'

/** Lines one read returns. */
export const LOG_PAGE = 25
/** Callers the filter offers. */
export const MAX_FILTER_SITES = 100

export interface LogDeps {
  readonly log: Pick<SigningLog, 'page' | 'principals'>
  readonly service: Pick<WalletService, 'sources'>
  readonly display: (origin: string) => string
}

export interface LogRow {
  /** The line's place from the oldest: the next page asks for the lines before it. */
  readonly seq: number
  readonly at: number
  readonly site: string
  readonly principal: string
  readonly account: string
  readonly what: string
  readonly result: 'Signed' | 'Rejected' | 'Failed'
}

export interface LogReading {
  readonly rows: readonly LogRow[]
  /** The place the next read starts before, or null when no older line is left. */
  readonly older: number | null
  readonly sites: ReadonlyArray<{ readonly principal: string, readonly label: string }>
}

const RESULTS: Readonly<Record<SigningLogEntry['outcome'], LogRow['result']>> = { signed: 'Signed', rejected: 'Rejected', failed: 'Failed' }

/** The caller as the person knows it: a site by its address, an integration by its name and the site that offers it. */
export function callerWords (principal: string, display: (origin: string) => string): string {
  const parsed = parsePrincipal(principal)
  if (parsed?.kind === 'site') return display(parsed.origin)
  if (parsed?.kind === 'integration') return `${parsed.declarationId} (integration of ${display(parsed.origin)})`
  if (parsed?.kind === 'extension') return 'An extension'
  return 'Orivon'
}

function whatWords (entry: SigningLogEntry): string {
  if (entry.kind === 'cipher') return entry.operation === 'encrypt' ? 'Encrypted a message' : 'Decrypted a message'
  if (entry.headline === undefined) return `Signed ${entry.operation}`
  return entry.readBy === undefined ? entry.headline : `${entry.readBy}: ${entry.headline}`
}

const accountOf = (summary: Parameters<typeof accountName>[0] | undefined): string => summary === undefined ? 'An account that is not available' : accountName(summary)

export async function readLog (deps: LogDeps, options: { readonly before?: number, readonly principal?: string }): Promise<LogReading> {
  const read = await deps.service.sources()
  const page = deps.log.page({ limit: LOG_PAGE, ...(options.before === undefined ? {} : { before: options.before }), ...(options.principal === undefined ? {} : { principal: options.principal }) })
  const rows = page.entries.map(({ seq, entry }): LogRow => ({
    seq,
    at: entry.at,
    site: callerWords(entry.principal, deps.display),
    principal: entry.principal,
    account: accountOf(read.accounts.find((offer) => offer.entryId === entry.accountEntryId && offer.summary.id === entry.accountId)?.summary),
    what: whatWords(entry),
    result: RESULTS[entry.outcome]
  }))
  const last = rows[rows.length - 1]
  return {
    rows,
    older: page.more && last !== undefined ? last.seq : null,
    sites: deps.log.principals(MAX_FILTER_SITES).map((principal) => ({ principal, label: callerWords(principal, deps.display) }))
  }
}
