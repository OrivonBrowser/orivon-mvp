// What the verifier installs on each session that can reach it: the certificate check, and the
// gate that holds a request to a verifier-served host until the host listens. The subsystem
// passes in what it owns, each as a getter so a later change reaches the next request.

import type { Session } from 'electron'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { NameRouter } from '../../protocols/name-router.js'
import { noteCertificate } from '../auth/note-certificate.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { ACCEPT, CHROMIUM_VERDICT, REJECT, certificateJudgeOf, refusalNote, unroutedRefusalNote, verifierCertificateVerdict } from './certificate-check.js'
import { installFirstContact, noteAcceptedConnection } from './first-contact-sessions.js'
import type { ListeningGate } from './listening-gate.js'
import { targetsVerifiedHost, verifiedHostFilter } from './partition-stamp.js'
import { VERDICT_MEMORY } from './remembered-verdict.js'
import type { VerdictMemory } from './remembered-verdict.js'
import { decisionOnSession } from './session-decision.js'
import type { AskRouteOf } from './session-decision.js'

/** What the hooks read from the subsystem. */
export interface SessionHookInputs {
  readonly fingerprint: () => string | undefined
  readonly hostDown: () => string | undefined
  readonly hostAsleep: () => boolean
  readonly startHost: () => void
  readonly listeningGate: ListeningGate
  /** The route the front that carries `session`'s requests files its decisions under (`session-decision.ts`), asked through the route controller. */
  readonly askRouteOf: AskRouteOf<Session>
}

/** What the certificate check reads of the browser's names: the decision made for a host, the path of a host (the router's, as the launch map leaves it), the launch's own pending names, and where it notes that it ran. */
export interface CertificateNames {
  readonly router: Pick<NameRouter, 'decisionOf'>
  readonly addresses: Pick<ProtocolAddresses, 'pathOfHost' | 'pendingSuffixOf'>
  readonly memory?: Pick<VerdictMemory, 'consulted'>
}

const BROWSERS_NAMES: CertificateNames = { router: NAME_ROUTER, addresses: BUILTIN_ADDRESSES, memory: VERDICT_MEMORY }

/**
 * The certificate check of one session. Who judges a host's certificate comes from `certificateJudgeOf`, over the path the name router puts the host on
 * and the decision the front on this session's own route recorded for it: this run's certificate alone for a name the verifier serves, Chromium's verdict for
 * a host on the engine path and for an address the chain gave. The decision is read under the route the session's front asks on
 * (`SessionHookInputs.askRouteOf`), never under the tunnel the session is pointed through: a session on the shared identity asks on the host's own road
 * whichever tunnel it leaves by.
 *
 * A host the launch did not map (a namespace an installed resolver brought since) is judged by this run's certificate too, so the certificate of whatever server DNS
 * answers is never taken for it; what keeps a request for it from a DNS server is the stop in `../route/`, and this check is the last line if one slips past.
 *
 * The network service keeps the verdict for a certificate and host and asks this check once, so a host whose judge changes after the table moves can keep failing
 * on the earlier verdict: `remembered-verdict.ts` says why.
 */
export function installCertificateCheck (target: Session, inputs: SessionHookInputs, names: CertificateNames = BROWSERS_NAMES): void {
  target.setCertificateVerifyProc((request, callback) => {
    names.memory?.consulted(request.hostname)
    const fingerprint = inputs.fingerprint()
    const down = inputs.hostDown()
    const path = names.addresses.pathOfHost(request.hostname)
    const decision = path === 'integration' ? decisionOnSession(names.router, inputs.askRouteOf, target, request.hostname) : undefined
    const judge = certificateJudgeOf(path, decision)
    const verdict = verifierCertificateVerdict(judge, request.certificate.fingerprint, fingerprint)
    if (verdict === REJECT) {
      const hostState = down !== undefined ? `down: ${down}` : inputs.hostAsleep() ? 'asleep' : 'running'
      const unrouted = request.hostname.endsWith('.') || names.addresses.pendingSuffixOf(request.hostname) !== undefined
      console.error(unrouted ? unroutedRefusalNote(request.hostname, request.certificate.fingerprint) : refusalNote(request.hostname, request.certificate.fingerprint, fingerprint, hostState))
    }
    // Only a connection that was accepted can describe the page that loaded: Chromium's own checks passed, or the verifier's certificate matched.
    noteCertificate(request.hostname, verdict === ACCEPT || (verdict === CHROMIUM_VERDICT && request.errorCode === 0), request.validatedCertificate, request.certificate)
    callback(verdict)
    if (verdict === ACCEPT) noteAcceptedConnection(target, request.hostname)
  })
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
