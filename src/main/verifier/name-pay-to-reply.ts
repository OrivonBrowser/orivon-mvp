// The shape of the verifier host's answer to a read of the account a name is paid to, as main takes it: the host is a separate process and may lie, so every field
// is bounded here. The account is text in the characters an address is written in, no longer than one, or none; the source is a name the person can be shown.

import { MAX_ANSWERED_BY, MAX_PAY_RECIPIENT } from '../../protocols/verifier-host/protocol.js'
import { isCount, isRecord, isShortString } from './host-message-guards.js'

const RECIPIENT_TEXT = /^[\x21-\x7e]+$/
/** Control and format characters (bidi overrides, zero-width joiners): text the person is shown carries none. */
const UNSHOWABLE = /[\p{Cc}\p{Cf}]/u

/** The success of a `name-pay-to` reply: the account, or null for a name that holds none, and who answered it. */
export function isNamePayToAnswer (reply: Record<string, unknown>): boolean {
  const { recipient, provenance } = reply
  return (recipient === null || (isShortString(recipient, MAX_PAY_RECIPIENT) && RECIPIENT_TEXT.test(recipient))) &&
    isRecord(provenance) && isShortString(provenance['by'], MAX_ANSWERED_BY) && !UNSHOWABLE.test(provenance['by']) &&
    typeof provenance['proven'] === 'boolean' && (provenance['block'] === undefined || isCount(provenance['block']))
}
