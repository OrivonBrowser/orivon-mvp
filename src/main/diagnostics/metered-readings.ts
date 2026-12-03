// What a report states about what is held and spent: sockets per app, calls per metered group, the budgets the person set, and the TLS listeners apps hold.
// Numbers and kinds only, never an origin, an integration or what a call asked or answered; a listener's certificate says only what it calls itself.
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'

/** What one installed app holds in the broker against what it may hold: numbers only, so a report names no app. */
export interface AppSocketReading {
  /** Sockets, listeners and accepted connections it has open; what its allowance counts. */
  readonly open: number
  /** Calls it has running or waiting, among them every connection attempt that has not answered. */
  readonly inFlight: number
  readonly allowance: number
}

/** The most apps a report lists: the ones holding the most. */
export const REPORTED_APPS = 8

/**
 * What one holder has spent of a metered group today against what it may: the standard's code and group and who holds the grant
 * as a kind, never an origin or an integration, and never what a call asked or answered. Each says whether the person set its figure, and a site's
 * use through an integration is one more kind.
 */
export interface MeteredReading {
  /** Who holds the grant; `site-through-integration` is a site's use of an integration's group through it, against the figure the site is held to. */
  readonly kind: 'site' | 'integration' | 'extension' | 'site-through-integration'
  readonly code: string
  readonly group: string
  readonly used: number
  /** The daily budget, `no limit` for a holder with none, or null when the holder's grant of the group has gone. For a site through an integration, the figure it is held to. */
  readonly budget: DailyBudget | null
  readonly refused: number
  /** Whether the budget is a figure the person set (for a site through an integration, the figure it is held to) or what the holder gets when none was set: the default of its kind, or for a site through an integration its share. Absent when the grant is gone. */
  readonly figure?: 'set' | 'unasked'
}

/** How many daily budgets the person set this run, by who holds the grant: a count, never which holder or what number. */
export interface BudgetChangeReading {
  readonly kind: 'site' | 'integration' | 'extension'
  readonly changes: number
}

/** The kinds that had a budget set, as counts: a kind nobody set one for says nothing. */
export function budgetChangeReadings (counts: readonly BudgetChangeReading[]): BudgetChangeReading[] {
  return counts.filter(({ changes }) => changes > 0).map(({ kind, changes }) => ({ kind, changes }))
}

/** The most metered groups a report lists: the ones refused most, then spent most. */
export const REPORTED_METERED = 8

/** The groups that counted a call or refused one today. A group nobody used says nothing about why another ran out. */
export function meteredReadings (readings: readonly MeteredReading[]): MeteredReading[] {
  return readings
    .filter(({ used, refused }) => used > 0 || refused > 0)
    .sort((a, b) => b.refused - a.refused || b.used - a.used)
    .slice(0, REPORTED_METERED)
    .map(({ kind, code, group, used, budget, refused, figure }) => ({ kind, code, group, used, budget, refused, ...(figure === undefined ? {} : { figure }) }))
}

/** The apps that hold anything, the fullest first. An idle app says nothing about why another ran out. */
export function appSocketReadings (usages: readonly AppSocketReading[]): AppSocketReading[] {
  return usages
    .filter(({ open, inFlight }) => open > 0 || inFlight > 0)
    .sort((a, b) => b.open - a.open || b.inFlight - a.inFlight)
    .slice(0, REPORTED_APPS)
    .map(({ open, inFlight, allowance }) => ({ open, inFlight, allowance }))
}

/** One TLS listener an app holds (`orivon.net.listenSecure`), as a report states it: what the app's own certificate calls itself, never the certificate, a key or a passphrase. */
export interface TlsListenerReading {
  readonly port: number
  readonly scope: 'local' | 'network'
  /** The served certificate's subject on one printable line, or `not read yet` for a `pfx` bundle until a handshake has read it. */
  readonly subject: string
  /** The certificate's expiry as Node prints it (`valid_to`), or `not read yet`. */
  readonly validTo: string
  /** Connections whose handshake failed or ran out of time. */
  readonly handshakesFailed: number
  /** The runtime's own code for the latest failure (`ERR_SSL_...`), or `none`. */
  readonly lastErrorCode: string
}

/** The most TLS listeners a report lists: the ones with the most failed handshakes. */
export const REPORTED_TLS_LISTENERS = 8

const NOT_READ_YET = 'not read yet'
const SUBJECT_CHARS = 120

/** `text` as one short printable-ASCII line: what a certificate's own words may not be trusted to be. */
function oneLine (text: string): string {
  return text.replace(/[^\x20-\x7e]/g, '?').slice(0, SUBJECT_CHARS)
}

/**
 * The TLS listeners the apps hold, the ones failing most first. Every field is picked by name and shaped: the
 * input is the broker's own report of a listener, but nothing a listener was given (a key, a passphrase, a PEM) can
 * ride an extra property into a report, and an error code that is not a code is not repeated.
 */
export function tlsListenerReadings (listeners: ReadonlyArray<{
  readonly port: number
  readonly scope: 'local' | 'network'
  readonly subject?: string
  readonly validTo?: string
  readonly handshakesFailed: number
  readonly lastErrorCode?: string
}>): TlsListenerReading[] {
  return [...listeners]
    .sort((a, b) => b.handshakesFailed - a.handshakesFailed || a.port - b.port)
    .slice(0, REPORTED_TLS_LISTENERS)
    .map(({ port, scope, subject, validTo, handshakesFailed, lastErrorCode }) => ({
      port,
      scope,
      subject: subject === undefined ? NOT_READ_YET : oneLine(subject),
      validTo: validTo === undefined ? NOT_READ_YET : oneLine(validTo),
      handshakesFailed,
      lastErrorCode: lastErrorCode === undefined ? 'none' : /^[A-Za-z0-9_]{1,64}$/.test(lastErrorCode) ? lastErrorCode : 'other'
    }))
}
