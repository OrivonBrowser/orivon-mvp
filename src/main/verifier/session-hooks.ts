// What the verifier installs on each session that can reach it: the certificate check, and the
// gate that holds a request to a verifier-served host until the host listens. The subsystem
// passes in what it owns, each as a getter so a later change reaches the next request.

import type { Session } from 'electron'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { noteCertificate } from '../auth/note-certificate.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { ACCEPT, CHROMIUM_VERDICT, REJECT, refusalNote, unroutedRefusalNote, verifierCertificateVerdict } from './certificate-check.js'
import { installFirstContact, noteAcceptedConnection } from './first-contact-sessions.js'
import type { ListeningGate } from './listening-gate.js'
import { targetsVerifiedHost, verifiedHostFilter } from './partition-stamp.js'

/** What the hooks read from the subsystem. */
export interface SessionHookInputs {
  readonly fingerprint: () => string | undefined
  readonly hostDown: () => string | undefined
  readonly hostAsleep: () => boolean
  readonly startHost: () => void
  readonly listeningGate: ListeningGate
}

/** The sessions the certificate check is installed on, held weakly: a session that has gone needs nothing closed. */
const checkedSessions = new Set<WeakRef<Session>>()

/**
 * The certificate check of one session. A host the verifier serves or is to serve (`claimedByVerifier`: mapped at launch, or
 * claimed by a resolver installed since) is accepted only with this run's certificate: a claimed name Chromium was not told
 * to send here reaches whatever DNS answers, and that server's certificate is never taken for it. The one exception is a
 * residual: a certificate Chromium verified for the host before it was claimed keeps its verdict for as long as the network
 * service caches it (up to 30 minutes), because Electron has no call that forgets one; `closePooledConnections` ends the
 * open sockets, and the cached verdict stays.
 */
export function installCertificateCheck (target: Session, inputs: SessionHookInputs, addresses: Pick<ProtocolAddresses, 'claimedByVerifier' | 'routesToVerifier'> = BUILTIN_ADDRESSES): void {
  checkedSessions.add(new WeakRef(target))
  target.setCertificateVerifyProc((request, callback) => {
    const fingerprint = inputs.fingerprint()
    const down = inputs.hostDown()
    const verdict = verifierCertificateVerdict(request.hostname, request.certificate.fingerprint, fingerprint, (host) => addresses.claimedByVerifier(host))
    if (verdict === REJECT) {
      const hostState = down !== undefined ? `down: ${down}` : inputs.hostAsleep() ? 'asleep' : 'running'
      console.error(addresses.routesToVerifier(request.hostname) ? refusalNote(request.hostname, request.certificate.fingerprint, fingerprint, hostState) : unroutedRefusalNote(request.hostname, request.certificate.fingerprint))
    }
    // Only a connection that was accepted can describe the page that loaded: Chromium's own checks passed, or the verifier's certificate matched.
    noteCertificate(request.hostname, verdict === ACCEPT || (verdict === CHROMIUM_VERDICT && request.errorCode === 0), request.validatedCertificate, request.certificate)
    callback(verdict)
    if (verdict === ACCEPT) noteAcceptedConnection(target, request.hostname)
  })
}

/**
 * Ends the pooled connections of every session the certificate check is installed on, and the requests in flight on them,
 * so that no open socket outlives a change in which hosts are accepted only with this run's certificate. It does not reach
 * Chromium's cache of certificate verdicts. A session that cannot close is logged and the others still are.
 */
export async function closePooledConnections (): Promise<void> {
  const sessions: Session[] = []
  for (const ref of [...checkedSessions]) {
    const target = ref.deref()
    if (target === undefined) checkedSessions.delete(ref)
    else sessions.push(target)
  }
  const results = await Promise.allSettled(sessions.map(async (target) => { await target.closeAllConnections() }))
  for (const result of results) if (result.status === 'rejected') console.warn(`[verifier] a session's open connections could not be ended: ${String(result.reason)}`)
}

/**
 * Holds a request to a verifier-served host until the host listens, so a
 * page opened in the first moments after launch loads instead of landing on
 * the connection-refused page, and then lets the first request to each host
 * connect before the others (first-contact.ts). Default session only, like the
 * stamp above: the other sessions that reach the verifier register their own handlers.
 */
export function installListeningGate (target: Session, inputs: SessionHookInputs): void {
  const firstContact = installFirstContact(target)
  webRequestOwnerFor(target).onBeforeRequest(0, verifiedHostFilter(), targetsVerifiedHost, async (details, current) => {
    inputs.startHost()
    await inputs.listeningGate.whenSettled()
    await firstContact(details.url, details.id)
    return current
  })
}
