// The shape of what the host answers to the list of a site's pins: the host is a separate process, so main reads each answer as untrusted and
// takes it only within the bounds the page's own result has.

import { isCount, isRecord } from './host-message-guards.js'

/** A CID in the one spelling the host hands out: base32 CIDv1, lowercase. */
const CID_TEXT = /^b[a-z2-7]{20,120}$/

export function isPin (value: unknown): boolean {
  return isRecord(value) && typeof value['cid'] === 'string' && CID_TEXT.test(value['cid']) && (value['blocks'] === undefined || isCount(value['blocks'])) && (value['bytes'] === undefined || isCount(value['bytes']))
}
