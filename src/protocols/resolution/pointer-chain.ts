import type { NameRecord, PointerStep, Provenance } from './records.js'

export type PointerChainVerdict =
  | { readonly verified: true }
  /** The first hop that could not be verified, for the evidence to name. */
  | { readonly verified: false, readonly unverified: PointerStep | undefined }

/** Whether the hop was proven: a chain read counts only when the node that answered proves its answers, and an installed name resolver's only when it says it proved this one. */
export function provenVia (provenance: Provenance): boolean {
  return (provenance.via === 'chain' && provenance.answeredBy.proven) || (provenance.via === 'integration' && provenance.proven) || provenance.via === 'fixture' || provenance.via === 'address'
}

function stepVerified (step: PointerStep): boolean {
  switch (step.step) {
    // A record that already holds what a DNS name published was read from DNS, whoever is said to have named it.
    case 'contenthash': return provenVia(step.provenance) && !(step.pointer.kind === 'dnslink' && step.pointer.target !== undefined)
    // A TXT record anyone on the DNS path can forge; the bytes are still
    // checked against the CID it names, which is why this is not a failure.
    case 'dnslink': return false
  }
}

/**
 * Whether every hop from the name to the content's root was verified: the
 * Delivery level's D2 rung, when the content is also content-addressed, for
 * a live page and for an installed app's stored chain alike. DDOC is the
 * bytes' question, not this one. An empty chain proves nothing.
 */
export function pointerChainVerdict (steps: readonly PointerStep[]): PointerChainVerdict {
  if (steps.length === 0) return { verified: false, unverified: undefined }
  const unverified = steps.find((step) => !stepVerified(step))
  return unverified === undefined ? { verified: true } : { verified: false, unverified }
}

/** The first hop of a mount: the name's pointer, with the type of the record it came from unless that is the contenthash, so the evidence names the record that was loaded. */
export function firstStep (name: string, record: NameRecord): PointerStep {
  return { step: 'contenthash', name, pointer: record.pointer, provenance: record.provenance, ...(record.type !== 'contenthash' && { record: record.type }) }
}
