// Transcribed from docs/architecture/handle-contracts.md's "Errors" section.
// That document is the specification; this file must not diverge from it.
//
// OrivonError is declared as an interface rather than a class because this
// directory emits no runtime code -- a `class` would. The broker constructs
// the concrete error object; every consumer only needs its shape.

/**
 * Closed enum. An app may switch on this exhaustively and treat an
 * unrecognised value as a bug, not a case to silently ignore.
 *
 * Adding a code is a BREAKING CHANGE once orivonApiVersion reaches 1
 * (handle-contracts.md's "Versioning" section). While it is 0, the surface is unstable
 * by declaration and codes may still be added.
 */
export type OrivonErrorCode =
  /**
   * Outside what was granted: pattern mismatch, undeclared capability,
   * privileged port, blocked address range.
   *
   * Uniform across every reason for denial, and never carries a
   * platformCode -- see the note on that field.
   */
  | 'denied'
  /** The grant authorising this handle was withdrawn. See handle-contracts.md's "Revocation" section. */
  | 'revoked'
  /** The peer could not be reached: refused, no route, DNS failure. */
  | 'unreachable'
  /** The operation exceeded its deadline. */
  | 'timeout'
  /** The peer terminated an established connection abruptly. */
  | 'reset'
  /** Operation attempted on a handle that is already closed. */
  | 'closed'
  /**
   * A resource limit was hit: quota, socket count, in-flight cap. See ./limits.js.
   * A call of a metered group (./standards.js) whose daily budget is spent also
   * rejects `'limit'`, with `platformCode` `BUDGET_REASON`, unless the person,
   * asked first, raises the budget: the call then goes on. A site's grant carries
   * a daily budget by default; an integration's carries one only when the person
   * sets it.
   */
  | 'limit'
  /** Malformed argument: bad path, bad address, bad option. */
  | 'invalid'
  /** The named file or directory does not exist. */
  | 'notFound'
  /** The named file or directory already exists. */
  | 'exists'
  /**
   * A broker fault: a part of the shell the call needs is missing, or a state
   * it keeps could not be written. Always logged. An app is not meant to meet
   * it, except in one case that is PROVISIONAL: `orivon.app.manifest()` from a
   * page whose origin has no registered manifest (an ordinary tab) rejects
   * `'internal'`. A dedicated answer for "no manifest registered for this
   * page" would settle it, and is to be decided before orivonApiVersion
   * reaches 1; until then an app must not switch on `'internal'` for it.
   */
  | 'internal'
  /**
   * The operation was permitted but the resource it needs is not there right
   * now -- `orivon.secrets`, when the identity seed it derives from has no OS
   * keyring to persist in (ADR-0033). Distinct from `'denied'`: the app HOLDS
   * the grant, and the same call may succeed later on a machine where a
   * keyring becomes reachable.
   */
  | 'unavailable'

export interface OrivonError extends Error {
  readonly code: OrivonErrorCode

  /**
   * The underlying engine's own detail -- a Node errno today (ECONNREFUSED,
   * ENOENT, ...), whatever another engine would expose.
   *
   * ADVISORY AND UNVERSIONED. An app that branches on this is coding against
   * the engine underneath rather than against Orivon, and may need adjusting
   * if that engine changes. It exists so
   * orivon-node-shim can reconstruct a faithful Node Error, because
   * `err.code === 'ECONNREFUSED'` is a real Node idiom that must keep working
   * through the shim.
   *
   * Present for every code EXCEPT 'denied', for an attempt the app was
   * permitted to make. Owner decision, 2026-08-26: apps get the true, specific
   * reason for a failure, because withholding it breaks the large body of
   * existing Node code that branches on specific errnos to drive retry and
   * fallback logic.
   *
   * The one value a page may rely on is `BUDGET_REASON` on `'limit'` (./standards.js).
   *
   * NEVER present when `code` is 'denied'. If denials varied by reason, an app
   * could iterate through them and map exactly which pattern, port or address
   * class is blocked, turning the permission boundary itself into a probe
   * target.
   */
  readonly platformCode?: string

  /** The handle the failure relates to, when the failure has one. */
  readonly handleId?: string
}
