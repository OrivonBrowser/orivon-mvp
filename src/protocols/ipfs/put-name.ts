// The name and record a page hands in to be put, as far as they can be checked without a signature: the name is an IPNS key in its one canonical base36 spelling and the record is
// within the IPNS spec's ceiling. Light, so that the browser's main process can check what it forwards without bundling the IPNS library the verifier host checks the signature with.

import { canonicalKey } from './names.js'

/** The IPNS spec's own ceiling for a record. */
export const MAX_RECORD_BYTES = 10 * 1024

/** The name text as a key in its one canonical spelling, or undefined: a DNS name and any other spelling are no key this puts a record under. */
export function putNameOf (text: unknown): string | undefined {
  if (typeof text !== 'string' || text.length === 0 || text.length > 100 || text.includes('.')) return undefined
  const canonical = canonicalKey(text)
  return canonical === text ? canonical : undefined
}
