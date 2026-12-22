// What a session that can reach the verifier is given: the certificate check for its hosts, and a request held until the
// host listens. The host's state is read through what is passed in. Tied to Electron through the session.

import type { Session } from 'electron'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { noteCertificate } from '../auth/note-certificate.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { ACCEPT, CHROMIUM_VERDICT, REJECT, refusalNote, verifierCertificateVerdict } from './certificate-check.js'
import { installFirstContact, noteAcceptedConnection } from './first-contact-sessions.js'
import type { ListeningGate } from './listening-gate.js'
import { targetsVerifiedHost, verifiedHostFilter } from './partition-stamp.js'

export interface HostNow {
  readonly fingerprint: string | undefined
  readonly hostDown: string | undefined
  readonly hostAsleep: boolean
}

export function checkCertificates (target: Session, now: () => HostNow): void {
  target.setCertificateVerifyProc((request, callback) => {
    const { fingerprint, hostDown, hostAsleep } = now()
    const verdict = verifierCertificateVerdict(request.hostname, request.certificate.fingerprint, fingerprint, (host) => BUILTIN_ADDRESSES.routesToVerifier(host))
    if (verdict === REJECT) console.error(refusalNote(request.hostname, request.certificate.fingerprint, fingerprint, hostDown !== undefined ? `down: ${hostDown}` : hostAsleep ? 'asleep' : 'running'))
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
 * partition stamp: the other sessions that reach the verifier register their own handlers.
 */
export function installListeningGate (target: Session, startHost: () => void, gate: ListeningGate, pageAsked: () => void): void {
  const firstContact = installFirstContact(target)
  webRequestOwnerFor(target).onBeforeRequest(0, verifiedHostFilter(), targetsVerifiedHost, async (details, current) => {
    // A page asked for (typed, reloaded, Try again) ends the wait after a failed checkpoint fetch.
    if (details.resourceType === 'mainFrame') pageAsked()
    startHost()
    await gate.whenSettled()
    await firstContact(details.url, details.id)
    return current
  })
}
