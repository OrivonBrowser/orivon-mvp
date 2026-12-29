// Translating a raw error from an injected dependency into the closed
// OrivonErrorCode enum. Split out of ./index.ts (code-guidelines.md Rule 2)
// when udpBind pushed that file past 500 lines -- a pure move, no behaviour
// changed, so the diff is reviewable as one.
//
// SEPARATE FROM ./errors.ts ON PURPOSE. That file CONSTRUCTS errors this
// broker raises; this one TRANSLATES errors it caught from somewhere else.
// The two do meet: `isOrivonError` below is a stricter twin of `errors.ts`'s
// `isOrivonErrorLike`, and which of the two is correct is an open behavioural
// question (docs/open-questions.md A39) deliberately NOT answered by this
// move. Merging them blind is the thing A39 exists to prevent.

import { errnoOf, fail } from './errors.js'
import type { OrivonError, OrivonErrorCode } from '../contracts/index.js'

/**
 * Every value OrivonErrorCode actually has -- see contracts/errors.ts. Used
 * to recognise an error this broker already produced, not one still raw
 * from an injected dependency. Built from a `Record`, matching ./errors.ts's
 * own copy of this list, so a code contracts/errors.ts adds and this file
 * forgets is a type error rather than a silent misclassification.
 */
const ORIVON_ERROR_CODE_RECORD: Readonly<Record<OrivonErrorCode, true>> = {
  denied: true, revoked: true, unreachable: true, timeout: true, reset: true, closed: true,
  limit: true, invalid: true, notFound: true, exists: true, internal: true, unavailable: true
}
const ORIVON_ERROR_CODES: ReadonlySet<OrivonErrorCode> = new Set(Object.keys(ORIVON_ERROR_CODE_RECORD) as OrivonErrorCode[])

export function isOrivonError (error: unknown): error is OrivonError {
  return error instanceof Error && error.name === 'OrivonError' &&
    ORIVON_ERROR_CODES.has((error as { code?: OrivonErrorCode }).code as OrivonErrorCode)
}

/** Node errno -> OrivonErrorCode. Anything not listed here fails closed as 'internal'. */
const ERRNO_TO_CODE: Readonly<Record<string, OrivonErrorCode>> = {
  ENOENT: 'notFound',
  EEXIST: 'exists',
  ECONNREFUSED: 'unreachable',
  EHOSTUNREACH: 'unreachable',
  ENETUNREACH: 'unreachable',
  ENOTFOUND: 'unreachable',
  EAI_AGAIN: 'unreachable',
  ETIMEDOUT: 'timeout',
  ECONNRESET: 'reset',
  EPIPE: 'reset',
  EMFILE: 'limit',
  ENFILE: 'limit',
  ENOSPC: 'limit',
  EDQUOT: 'limit',
  EACCES: 'denied',
  EPERM: 'denied',
  EROFS: 'denied'
}

/** The words of every network operation that failed before a peer answered, whatever the system said: the one set a page reads of a refused or failed dial. */
export const NETWORK_FAILED = 'the network operation failed'

/** What a dial of the port kept closed that gave up waiting says, with no host and no port in it. */
export const NETWORK_TIMED_OUT = 'the network operation timed out'

/**
 * Maps a raw rejection from an injected dependency -- `deps.resolve`,
 * `deps.dial`, `deps.fs.readFile`, `deps.fs.writeFile` -- onto the closed
 * OrivonErrorCode enum. Before this fix none of the four was wrapped: an app
 * switching exhaustively on `err.code`, exactly as contracts/errors.ts's own
 * doc says it may, would see a raw Node errno such as 'ENOENT' -- a value
 * that same doc calls a bug to receive.
 *
 * An error this broker already threw (via `fail`, e.g. 'denied' from a
 * failed policy check) passes through unchanged -- mapping it a second time
 * would be a no-op at best and a lie at worst if two enum members ever
 * collided as strings.
 *
 * WRITES A FRESH MESSAGE, NEVER FORWARDS THE ORIGINAL. A raw fs error
 * message carries the confined absolute path (e.g. "ENOENT: ... open
 * '/apps/<sha256>/missing.txt'") -- handing that to the app tells it exactly
 * where its own confinement root sits (security-model.md T13b), the first
 * thing anything attacking policy/paths.ts wants to know. Only the errno
 * itself survives, as `platformCode` -- and errors.ts's own BrokerError
 * constructor already strips that for 'denied', so it does not need
 * repeating here.
 */
export function mapIoError (error: unknown, kind: 'net' | 'fs'): OrivonError {
  if (isOrivonError(error)) return error
  const errno = errnoOf(error)
  const code = errno === undefined ? 'internal' : (ERRNO_TO_CODE[errno] ?? 'internal')
  const message = kind === 'net' ? NETWORK_FAILED : 'the filesystem operation failed'
  return fail(code, message, undefined, errno)
}

/**
 * What a dial to a port nothing listens on answers a page: `unreachable`, `NETWORK_FAILED` and the system's own word. It is the answer for a port held for another principal (a listener
 * Orivon runs, a port an integration's declaration holds, a port another route holds) only where no dial to the port kept closed is possible: before the first one is picked, or when a dial
 * to it connected, which means something took it. Otherwise a held port is dialled at that port, and the system's own answer (its code, its words, its time) is what a page reads, as for a
 * closed one (`CreateBrokerOptions.closedPort`).
 */
export function closedPortRefusal (): OrivonError {
  return fail('unreachable', NETWORK_FAILED, undefined, 'ECONNREFUSED')
}

/**
 * Whether a rejection of a secure dial ended before any peer answered: an error the broker or an adapter made itself (`invalid` for credentials that do not load, `timeout`, `revoked`,
 * `unreachable`), or the system's own failure to connect (`syscall` `connect`). A failure past the connect (a handshake or a verification failure, a reset after the peer spoke) is not: some
 * peer answered. The dial of a held port reads it to tell a port kept closed from one something took.
 */
export function endedBeforePeer (error: unknown): boolean {
  return isOrivonError(error) || (error as { syscall?: unknown } | null)?.syscall === 'connect'
}

/**
 * Whether a dial gave up waiting: the adapter's own `timeout`. Whatever answers a loopback port never leaves a connection unanswered, so on the port kept closed it means something took the port
 * and holds the connection (a stalled handshake included), as a connection that opens does (`CreateBrokerOptions.closedPort`).
 */
export function dialTimedOut (error: unknown): boolean {
  return isOrivonError(error) && error.code === 'timeout'
}

/**
 * The words of a dial of the port kept closed that gave up waiting. The adapter's own name the port it dialled ("connecting to port <port> exceeded"), which is the port kept closed and not the one
 * the page asked, so a page would read it of a held port: this keeps the code and the system's word and names nothing.
 */
export function timedOutAtClosedPort (error: unknown): unknown {
  return isOrivonError(error) && error.code === 'timeout' ? fail('timeout', NETWORK_TIMED_OUT, undefined, error.platformCode) : error
}

/**
 * A rejection of a dial, as a page reads it. An adapter's own `unreachable` carries the address and the port it tried (`dialTcp`'s "could not connect to <address>:<port>"), which the answer for a
 * held port could not carry and which only a dial to a port that is not held would show; it is put in `NETWORK_FAILED`'s words, keeping the code and the system's word. Every other rejection is left to
 * `mapIoError`, which words a raw one the same way and passes another OrivonError through.
 */
export function dialRefusal (error: unknown): unknown {
  return isOrivonError(error) && error.code === 'unreachable' ? fail('unreachable', NETWORK_FAILED, undefined, error.platformCode) : error
}

/**
 * net.connectSecure's OWN error mapping, kept as its own function rather than
 * a branch inside `mapIoError` (../contracts/capability-api.ts's doc on
 * `connectSecure`, handle-contracts.md's Errors-section owner decision,
 * 2026-08-26): a failed handshake and a certificate/hostname mismatch are
 * 'unreachable' with the real platformCode, exactly like a raw dial failure
 * -- the attempt was one the app was permitted to make, so it gets the true,
 * specific reason, never a generic denial.
 *
 * NOT FOLDED INTO ERRNO_TO_CODE. Node's TLS/OpenSSL binding reports a failed
 * handshake as a `.code` string -- 'CERT_HAS_EXPIRED',
 * 'ERR_TLS_CERT_ALTNAME_INVALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', and more --
 * that is not a POSIX errno and does not belong in that table. Everything
 * else about the shape is identical to `mapIoError`'s: pass an already-
 * mapped OrivonError through unchanged, keep the platformCode, write a fresh
 * message rather than forwarding OpenSSL's own text (which is not shaped to
 * be handed to an app).
 *
 * A POSIX errno means the dial failed BEFORE any handshake -- no DNS answer,
 * no route, a closed port -- so it gets mapIoError's network message, not
 * "the secure connection failed", which would send whoever reads it looking
 * at certificates. The code stays 'unreachable' either way.
 *
 * THE ONE PLACE THIS TRANSLATION HAPPENS, on purpose: the conductor has
 * raised a live concern with the owner about whether 'unreachable' is the
 * right code for what may be an active interception rather than an ordinary
 * network failure (an app branching on the closed enum cannot tell the two
 * apart, and platformCode is all that carries the difference today).
 * Whichever way that lands, this is the only function that needs to change.
 */
export function mapTlsError (error: unknown): OrivonError {
  if (isOrivonError(error)) return error
  const errno = errnoOf(error)
  const beforeHandshake = errno !== undefined && Object.hasOwn(ERRNO_TO_CODE, errno)
  return fail('unreachable', beforeHandshake ? NETWORK_FAILED : 'the secure connection failed', undefined, errno)
}

