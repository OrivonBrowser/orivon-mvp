// How a log line names the principal of a host. A principal of an integration holds the origin of the site that offered it (`integration:<origin>#<id>`), and in a private session the
// origin is a site the person visited, which no line of that session's log may carry in a principal: there a host is its kind and a short hash that holds for this run, so two lines about one host
// still say they are about one, and nothing says whose it is. `hideSite` also removes the exact origin from a text, and leaves any other address a text quotes. Elsewhere the principal is the line's own, as the row the person sees is found by it. No Electron.
import { createHash, randomBytes } from 'node:crypto'
import { TEST_HOST_MARK, parsePrincipal, parseTestPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { MASK } from '../../protocols/servers/endpoint-mask.js'

/** Mixed into every hash, made once for the process: the same principal reads the same until the browser quits, and never the same in another run. */
const RUN = randomBytes(8)

/** Hex digits of the hash a private session's lines carry. */
const HASH_DIGITS = 8

/** The full stops, hyphens and underscores a declaration id may end in, which a sentence may also put after a principal: free text cannot tell the two apart, so a label leaves them out of what it hashes. */
const ENDING = /[._-]+$/

/** What a line writes for `principal`: the principal itself, or, in a private session, its kind and the hash of this run; the host that tests an install or an update is the install check. Two ids of one site that differ only in how they end read as one host. */
export function hostLabel (principal: Principal, privateSession: boolean): string {
  if (!privateSession) return principal
  const kind = parsePrincipal(principal)?.kind ?? (parseTestPrincipal(principal) === null ? 'principal' : 'install check')
  return `${kind} ${createHash('sha256').update(RUN).update(principal.replace(ENDING, '')).digest('hex').slice(0, HASH_DIGITS)}`
}

/** A principal of an integration inside a line of free text: `integration:`, an origin, `#` and a declaration id, and the mark of a host that tests an install or an update when it ends so. */
const PRINCIPAL_IN_TEXT = new RegExp(`integration:[^\\s#'"<>\`]+#[a-z0-9][a-z0-9._-]{0,63}(?:${TEST_HOST_MARK})?`, 'g')

/**
 * `text` with every principal of an integration in it written as `hostLabel` writes it, in a private session; the text of any other session as it is. For the lines a part writes whose
 * words it does not own (an error a call threw, what an integration reported), which may name a principal beyond the one the line is about. What a principal ends in is kept after its label.
 */
export function hostLabelsIn (text: string, privateSession: boolean): string {
  if (!privateSession) return text
  return text.replace(PRINCIPAL_IN_TEXT, (found) => `${hostLabel(found, true)}${ENDING.exec(found)?.[0] ?? ''}`)
}

/**
 * `text` with the principals in it and every address of `origin`'s site written as the label of `principal`, in a private session; the text of any other session as it is. For what a host that
 * could not open says of why: the engine's own message quotes the address it was asked to load, which is the site's.
 */
export function hideSite (text: string, principal: Principal, origin: string, privateSession: boolean): string {
  if (!privateSession) return text
  const escaped = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return hostLabelsIn(text, true).replace(new RegExp(`${escaped}[^\\s'"<>\`]*`, 'g'), hostLabel(principal, true))
}

/**
 * `write` that says every line with the principals in it written as `hostLabel` writes them, in a private session; any other session's `write` as it is. For a sink that many parts say their lines
 * through, so none of them has to know the session.
 */
export function labelledSink<Rest extends unknown[]> (write: (message: string, ...rest: Rest) => void, privateSession: boolean): (message: string, ...rest: Rest) => void {
  return privateSession ? (message, ...rest) => { write(hostLabelsIn(message, true), ...rest) } : write
}

/** A standard code that names the host which defines it (`LIST_0_1@bisq.eth`, `ETH_NET_0_1_READONLY@node.example`): the name, its two numbers, an optional profile, and the host. */
const CODE_WITH_HOST = /\b([A-Z][A-Z0-9]*(?:_[A-Z][A-Z0-9]*)*_\d{1,3}_\d{1,3}(?:_[A-Z][A-Z0-9]*)?)@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?/g

/**
 * `text` with the host of every standard code in it written as a mask, in a private session; the text of any other session as it is. A code's host is the site that defined the standard, which a person
 * may have visited, so a line of a private session says the code and not the host.
 */
export function codeHostsIn (text: string, privateSession: boolean): string {
  return privateSession ? text.replace(CODE_WITH_HOST, (_found, code: string) => `${code}@${MASK}`) : text
}
