// A computer whose date is days or months wrong sees servers' certificates as
// expired or not yet valid, and Chromium refuses them. This only notices that
// refusal, so the person can be told why; nothing is accepted because of it.

import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'

/** Servers that must be refused for their certificate's dates before the computer's own date is named: one server's certificate can lapse by itself. */
const REFUSING_SERVERS = 2

/** Whether `error` is Chromium's refusal of a certificate outside its dates. */
export function isCertificateDateError (error: unknown): boolean {
  return /ERR_CERT_DATE_INVALID/.test(error instanceof Error ? error.message : String(error))
}

export interface CertificateDates {
  /** `fetch`, noting which origins were refused for their certificate's dates; one that answers is taken off. */
  readonly watch: (fetch: WebFetch) => WebFetch
  /** Whether enough origins are refused at once that this computer's date is the likely cause. */
  readonly dateLooksWrong: () => boolean
}

export function certificateDates (): CertificateDates {
  const refused = new Set<string>()
  return {
    watch: (fetch) => async (url, init) => {
      const { origin } = new URL(url)
      try {
        const response = await fetch(url, init)
        refused.delete(origin)
        return response
      } catch (error) {
        if (isCertificateDateError(error)) refused.add(origin)
        throw error
      }
    },
    dateLooksWrong: () => refused.size >= REFUSING_SERVERS
  }
}

/** What the person is told, with the date the computer shows, in its own time zone. */
export function wrongDateReason (now: Date = new Date()): string {
  const shown = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  return `this computer's date looks wrong (it says ${shown}), so the servers' certificates are refused as expired or not yet valid. Set the date and time in the system's settings`
}
