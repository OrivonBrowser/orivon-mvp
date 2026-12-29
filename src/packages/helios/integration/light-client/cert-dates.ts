// Why Chromium refuses every server's certificate at once: a computer whose date is days or months wrong sees them as
// expired or not yet valid, and a program that answers in the servers' place with a certificate of its own, which this
// computer does not trust, is refused for that. This only notices the refusal, so the person can be told why; nothing
// is accepted because of it.

import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'

/** Servers that must be refused alike before the computer or its network is named: one server's certificate can be wrong by itself. */
const REFUSING_SERVERS = 2

/** Whether `error` is Chromium's refusal of a certificate outside its dates. */
export function isCertificateDateError (error: unknown): boolean {
  return /ERR_CERT_DATE_INVALID/.test(error instanceof Error ? error.message : String(error))
}

/** Whether `error` is Chromium's refusal of a certificate signed by nobody this computer trusts. */
export function isUntrustedCertificateError (error: unknown): boolean {
  return /ERR_CERT_AUTHORITY_INVALID/.test(error instanceof Error ? error.message : String(error))
}

export const UNTRUSTED_REASON = "a program on this computer or this network answers in place of Ethereum's servers, with a certificate this computer does not trust. An antivirus or a company proxy that reads HTTPS does this; so can a network's sign-in page"

export interface CertificateDates {
  /** Whether enough origins are refused at once as signed by nobody trusted. */
  readonly signerUntrusted: () => boolean
  /** `fetch`, noting which origins were refused for their certificate's dates; one that answers is taken off. */
  readonly watch: (fetch: WebFetch) => WebFetch
  /** Whether enough origins are refused at once that this computer's date is the likely cause. */
  readonly dateLooksWrong: () => boolean
}

export function certificateDates (): CertificateDates {
  const refused = new Set<string>()
  const untrusted = new Set<string>()
  return {
    watch: (fetch) => async (url, init) => {
      const { origin } = new URL(url)
      try {
        const response = await fetch(url, init)
        refused.delete(origin)
        untrusted.delete(origin)
        return response
      } catch (error) {
        if (isCertificateDateError(error)) refused.add(origin)
        if (isUntrustedCertificateError(error)) untrusted.add(origin)
        throw error
      }
    },
    dateLooksWrong: () => refused.size >= REFUSING_SERVERS,
    signerUntrusted: () => untrusted.size >= REFUSING_SERVERS
  }
}

/** What the person is told, with the date the computer shows, in its own time zone. */
export function wrongDateReason (now: Date = new Date()): string {
  const shown = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  return `this computer's date looks wrong (it says ${shown}), so the servers' certificates are refused as expired or not yet valid. Set the date and time in the system's settings`
}
