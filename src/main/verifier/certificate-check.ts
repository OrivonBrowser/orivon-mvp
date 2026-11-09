// What a session's certificate verify proc answers. Only a host the verifier
// serves is ever judged here; every other host keeps Chromium's own verdict.

/** Electron's verify-proc results: accept, reject, or use Chromium's verdict. */
export const ACCEPT = 0
export const REJECT = -2
export const CHROMIUM_VERDICT = -3

/**
 * A host the verifier serves (`servedByVerifier`: what the resolver rules send to it, and what a resolver claims) is
 * accepted only with the verifier's certificate of this run, matched by
 * fingerprint, and rejected otherwise, including before the verifier has
 * reported one. A process squatting the loopback port cannot present it
 * without the run's private key.
 */
export function verifierCertificateVerdict (hostname: string, fingerprint: string, expected: string | undefined, servedByVerifier: (host: string) => boolean): number {
  if (!servedByVerifier(hostname)) return CHROMIUM_VERDICT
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
