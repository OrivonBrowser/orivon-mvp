// How a log line names the principal of a host. A principal of an integration holds the origin of the site that offered it (`integration:<origin>#<id>`), and in a private session the
// origin is a site the person visited, which no line of that session's log may carry: there a host is its kind and a short hash that holds for this run, so two lines about one host
// still say they are about one, and nothing says whose it is. Elsewhere the principal is the line's own, as the row the person sees is found by it. No Electron.
import { createHash, randomBytes } from 'node:crypto'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'

/** Mixed into every hash, made once for the process: the same principal reads the same until the browser quits, and never the same in another run. */
const RUN = randomBytes(8)

/** Hex digits of the hash a private session's lines carry. */
const HASH_DIGITS = 8

/** What a line writes for `principal`: the principal itself, or, in a private session, its kind and the hash of this run. */
export function hostLabel (principal: Principal, privateSession: boolean): string {
  if (!privateSession) return principal
  const kind = parsePrincipal(principal)?.kind ?? 'principal'
  return `${kind} ${createHash('sha256').update(RUN).update(principal).digest('hex').slice(0, HASH_DIGITS)}`
}

/** A principal of an integration inside a line of free text: `integration:`, an origin, `#` and a declaration id. */
const PRINCIPAL_IN_TEXT = /integration:[^\s#'"<>`]+#[a-z0-9][a-z0-9._-]{0,63}/g

/**
 * `text` with every principal of an integration in it written as `hostLabel` writes it, in a private session; the text of any other session as it is. For the lines a part writes whose
 * words it does not own (an error a call threw, what an integration reported), which may name a principal beyond the one the line is about.
 */
export function hostLabelsIn (text: string, privateSession: boolean): string {
  if (!privateSession) return text
  return text.replace(PRINCIPAL_IN_TEXT, (found) => {
    // A full stop or hyphen after the id is taken for the sentence's own (an id that ends in one is labelled without it, which only changes its hash).
    const principal = [found.replace(/[._-]+$/, ''), found].find((candidate) => parsePrincipal(candidate) !== null)
    return principal === undefined ? hostLabel(found, true) : `${hostLabel(principal, true)}${found.slice(principal.length)}`
  })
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
