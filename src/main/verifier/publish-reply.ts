// The shape check of the node's answer to an announce or a name (`ipfs-publish`): the host is a separate process and its reply is read as
// untrusted, so each operation's answer must have the fields the shell reads, within the bounds the lists have.

import { PUNCH_STATES } from '../../protocols/ipfs-node/reach.js'
import { KEY_LABEL, KEY_MODES, MAX_KEEP_EVERY_SECONDS, MAX_KEPT_LISTED, MAX_KEYS, MAX_PEER_ADDRESS, MAX_PEER_ADDRESSES, MAX_PROVIDED, MIN_KEEP_EVERY_SECONDS } from '../../protocols/verifier-host/keep-protocol.js'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
/** A count that cannot be negative or fractional. */
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
/** A CID in the one spelling the host hands out: base32 CIDv1, lowercase. */
const CID_TEXT = /^b[a-z2-7]{20,120}$/
/** A name as the node makes it: the base36 CID of the key. */
const IPNS_NAME = /^k[0-9a-z]{40,80}$/
const isCidOrNull = (value: unknown): boolean => value === null || (typeof value === 'string' && CID_TEXT.test(value))
const isCountOrNull = (value: unknown): boolean => value === null || isCount(value)
const isPunchWord = (value: unknown): boolean => typeof value === 'string' && (PUNCH_STATES as readonly string[]).includes(value)
const isPunching = (value: unknown): boolean => isRecord(value) && isPunchWord(value['state']) && ['relaysKnown', 'relaysHeld', 'punched', 'failed'].every((count) => isCount(value[count]))

/** A name a site keeps, as the host lists it: the record's value, its end and the seconds between puts, with what the node said of it when it said. */
const isKept = (entry: unknown): boolean => isRecord(entry) && typeof entry['name'] === 'string' && IPNS_NAME.test(entry['name']) && typeof entry['value'] === 'string' && entry['value'].length <= 10_240 &&
  isCount(entry['validUntil']) && isCount(entry['every']) && entry['every'] >= MIN_KEEP_EVERY_SECONDS && entry['every'] <= MAX_KEEP_EVERY_SECONDS &&
  ['sequence', 'published', 'peers'].every((member) => entry[member] === undefined || isCount(entry[member]))

/** The answer to a put of a record: a verdict of stale with the highest sequence when the host said one, else what the put did. */
function isPut (value: Record<string, unknown>): boolean {
  if (value['verdict'] === 'stale') return value['highest'] === undefined || isCount(value['highest'])
  return value['verdict'] === 'ok' && isCount(value['validUntil']) && (value['checked'] === 'network' || value['checked'] === 'local') && (value['put'] === 'done' || value['put'] === 'pending') &&
    (value['sequence'] === undefined || isCount(value['sequence'])) && (value['peers'] === undefined || isCount(value['peers']))
}

/** The node's answer to an announce or a name, by the operation it was asked for: the shape the shell will read, with each list within its bound. */
export function isPublished (value: unknown): boolean {
  if (!isRecord(value)) return false
  const { op } = value
  const isProvided = (entry: unknown): boolean => isRecord(entry) && typeof entry['cid'] === 'string' && CID_TEXT.test(entry['cid']) && isCountOrNull(entry['announced'])
  const isKey = (entry: unknown): boolean => isRecord(entry) && typeof entry['label'] === 'string' && KEY_LABEL.test(entry['label']) && typeof entry['name'] === 'string' && IPNS_NAME.test(entry['name']) &&
    isCidOrNull(entry['cid']) && isCountOrNull(entry['sequence']) && isCountOrNull(entry['published'])
  switch (op) {
    case 'provide': return typeof value['cid'] === 'string' && CID_TEXT.test(value['cid']) && isCount(value['blocks']) && isCount(value['bytes'])
    case 'unprovide': return typeof value['cid'] === 'string' && CID_TEXT.test(value['cid'])
    case 'provided': return typeof value['reachable'] === 'boolean' && (value['punch'] === undefined || isPunchWord(value['punch'])) && Array.isArray(value['provided']) && value['provided'].length <= MAX_PROVIDED && value['provided'].every(isProvided)
    case 'key-create': return typeof value['label'] === 'string' && KEY_LABEL.test(value['label']) && typeof value['name'] === 'string' && IPNS_NAME.test(value['name'])
    case 'keys': return Array.isArray(value['keys']) && value['keys'].length <= MAX_KEYS && value['keys'].every(isKey)
    case 'key-delete': return typeof value['label'] === 'string' && KEY_LABEL.test(value['label'])
    case 'name-publish': return typeof value['name'] === 'string' && IPNS_NAME.test(value['name']) && typeof value['cid'] === 'string' && CID_TEXT.test(value['cid']) && isCount(value['sequence']) && isCount(value['peers']) && (value['put'] === undefined || value['put'] === 'done' || value['put'] === 'pending')
    case 'name-put': return isPut(value)
    case 'name-kept': return Array.isArray(value['kept']) && value['kept'].length <= MAX_KEPT_LISTED && value['kept'].every(isKept)
    case 'name-unkeep': return typeof value['kept'] === 'boolean'
    case 'name-forget': return isCount(value['count'])
    case 'peer-addresses': return typeof value['peer'] === 'string' && value['peer'].length <= 100 && Array.isArray(value['addresses']) && value['addresses'].length <= MAX_PEER_ADDRESSES && value['addresses'].every((address) => typeof address === 'string' && address.length <= MAX_PEER_ADDRESS)
    case 'publishing': {
      const { republishes } = value
      return typeof value['keys'] === 'string' && (KEY_MODES as readonly string[]).includes(value['keys']) && typeof value['plainLeft'] === 'boolean' && isCount(value['roots']) && isCount(value['names']) &&
        isRecord(republishes) && ['ok', 'no-peer', 'failed', 'skipped'].every((outcome) => isCount(republishes[outcome])) && (value['punch'] === undefined || isPunching(value['punch']))
    }
    default: return false
  }
}
