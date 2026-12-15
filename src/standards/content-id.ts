// The one spelling of a content id: the `cid:<id>` identifiers of the Web3 Score standard and the `cid` forms of the record types
// (`record-types/`) are written as a CIDv1 in base32, whichever version and base an address or a record carried it in.

import { CID } from 'multiformats/cid'

/** A content id as CIDv1 in base32, whichever version and base it came in; undefined for any other text. */
export function canonicalContentId (text: string): string | undefined {
  try {
    return CID.parse(text).toV1().toString()
  } catch {
    return undefined
  }
}
