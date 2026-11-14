// What a session's certificate verify proc answers. A host is judged by this run's certificate or by Chromium, according to the path
// the name router puts it on and what the front decided for it; no other host is judged here.

import type { NameDecision, NamePath } from '../../protocols/name-router.js'

/** Electron's verify-proc results: accept, reject, or use Chromium's verdict. */
export const ACCEPT = 0
export const REJECT = -2
export const CHROMIUM_VERDICT = -3

/** Whose verdict a connection's certificate gets: this run's alone (`run`), or Chromium's own (`chromium`). */
export type CertificateJudge = 'run' | 'chromium'

/**
 * Who judges the certificate of a host, from its path and the decision the front on the session's own route recorded for it (undefined when none did):
 *
 * | The host | The judge |
 * |---|---|
 * | on the engine path | Chromium |
 * | on the integration path, decided `address` or `engine` | Chromium |
 * | on the integration path, decided `content`, or not decided | this run's certificate |
 *
 * A decision is kept per host and route, not per connection, so a connection can read the decision of another for the same host. That is safe
 * because both mismatches fail closed: this run's certificate chains to no root Chromium trusts, so it never passes Chromium's verdict, and the
 * certificate a site shows for itself never matches the fingerprint of this run's, so it never passes the check of `run`.
 */
export function certificateJudgeOf (path: NamePath, decision: NameDecision | undefined): CertificateJudge {
  if (path === 'engine') return 'chromium'
  return decision === 'address' || decision === 'engine' ? 'chromium' : 'run'
}

/**
 * The verdict for a certificate the connection to a host presented. A host `run` judges is accepted only with the verifier's certificate of this
 * run, matched by fingerprint, and rejected otherwise, including before the verifier has reported one: a process squatting the loopback port cannot
 * present it without the run's private key. Every other host keeps Chromium's own verdict.
 */
export function verifierCertificateVerdict (judge: CertificateJudge, fingerprint: string, expected: string | undefined): number {
  if (judge === 'chromium') return CHROMIUM_VERDICT
  return expected !== undefined && fingerprint === expected ? ACCEPT : REJECT
}

const shortFingerprint = (fingerprint: string): string => fingerprint.replace(/^sha256\//, '').slice(0, 16)

/**
 * The line logged when the certificate of a host Chromium sends to the verifier is refused: the fingerprint main held, the
 * one it was shown, and what the host was doing. Such a refusal is never expected once the host listens, so the line is what
 * explains one in a test failure or a sent report. Fingerprints are cut to their first 16 characters: enough to tell
 * two apart, and the certificate is the run's own, not the site's.
 */
export function refusalNote (hostname: string, presented: string, expected: string | undefined, hostState: string): string {
  const held = expected === undefined ? 'no verifier certificate was known' : `the verifier's is ${shortFingerprint(expected)}`
  return `[verifier] refused certificate ${shortFingerprint(presented)} for ${hostname}: ${held} (host ${hostState})`
}

/**
 * The line logged when the certificate of a host the verifier serves but Chromium does not send there is refused. It is
 * expected, not a fault: another server answered for the name over DNS. The line says why that happened, so a report
 * explains a page that does not open.
 */
export function unroutedRefusalNote (hostname: string, presented: string): string {
  const why = hostname.endsWith('.')
    ? 'a name written with a trailing dot is not mapped, so it reaches DNS and not the verifier'
    : 'its namespace is claimed by an installed resolver but was not mapped at launch, so it reaches DNS and not the verifier, and opens after a restart'
  return `[verifier] refused certificate ${shortFingerprint(presented)} for ${hostname}: ${why}`
}
