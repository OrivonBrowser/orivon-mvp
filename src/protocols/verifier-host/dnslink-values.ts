// The DNSLink values a domain publishes (`dnslink-values`), for the shell's record of who publishes a site that a DNS name leads to.
// The answer is what DNS says and is never proven: whoever can change the answer on its way can change the value.

import { MAX_ADDRESS_NAME } from '../address.js'
import { dnslinkValues } from '../resolution/dnslink.js'
import type { ResolveTxt } from '../resolution/dnslink.js'
import { ResolutionError } from '../resolution/records.js'
import { clipMessage } from './protocol.js'
import type { CodeReply, DnslinkValuesAnswer, HostRequest } from './protocol.js'

type DnslinkValuesRequest = Extract<HostRequest, { kind: 'dnslink-values' }>

/** A name DNS can be asked about: labels of letters, digits and hyphens, with at least one dot, so a bare content key is never sent to a resolver. */
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

const refuse = (reason: string): CodeReply<never> => ({ ok: false, failure: 'refused', reason })

/** Reads the DNSLink values of `request.domain` through `resolveTxt`. A domain with none is `not-found`, a failed lookup `unavailable`. */
export async function dnslinkValuesOf (request: DnslinkValuesRequest, resolveTxt: ResolveTxt, cancelled?: AbortSignal): Promise<CodeReply<DnslinkValuesAnswer>> {
  const domain = request.domain.toLowerCase()
  if (domain.length > MAX_ADDRESS_NAME || !DOMAIN.test(domain)) return refuse('that is not a domain whose DNSLink this build reads')
  try {
    return { ok: true, values: await dnslinkValues(domain, resolveTxt, cancelled ?? new AbortController().signal) }
  } catch (error) {
    const reason = clipMessage(error instanceof Error ? error.message : String(error))
    if (error instanceof ResolutionError) {
      if (error.failure === 'not-found') return { ok: false, failure: 'not-found', reason }
      if (error.failure === 'invalid-name') return { ok: false, failure: 'refused', reason }
    }
    return { ok: false, failure: 'unavailable', reason }
  }
}
