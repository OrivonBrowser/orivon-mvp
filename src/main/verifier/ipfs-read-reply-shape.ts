// The shape of what the host answers to the reads of the IPFS node a page asks for (`ipfs-stat`, `ipfs-block`, `ipfs-providers`, `ipns-record`): the host is a
// separate process, so main reads each answer as untrusted and takes it only within the bounds the page's own result has.

import { MAX_BLOCK_BYTES, MAX_IPNS_RECORD_BYTES, MAX_PEER_ID_CHARS, MAX_PROVIDER_PEERS } from '../../protocols/verifier-host/protocol.js'
import { isCount, isRecord } from './host-message-guards.js'

/** What a lookup of providers answers: how many were found, whether it ran to its end, and at most `MAX_PROVIDER_PEERS` ids of letters and digits. */
function isProviders (value: unknown): boolean {
  return isRecord(value) && isCount(value['count']) && typeof value['complete'] === 'boolean' && Array.isArray(value['peers']) && value['peers'].length <= MAX_PROVIDER_PEERS &&
    value['peers'].every((peer) => typeof peer === 'string' && peer.length <= MAX_PEER_ID_CHARS && /^[A-Za-z0-9]+$/.test(peer))
}

/** What a read of a name's record answers: found with the record's bytes, its value and end; none; or ended with the end. The end and the sequence are numbers a page can hold. */
function isRecordAnswer (value: unknown): boolean {
  if (!isRecord(value) || (value['sequence'] !== undefined && !isCount(value['sequence']))) return false
  switch (value['state']) {
    case 'found': return value['record'] instanceof Uint8Array && value['record'].length <= MAX_IPNS_RECORD_BYTES && typeof value['value'] === 'string' && value['value'].length <= MAX_IPNS_RECORD_BYTES && isCount(value['validUntil'])
    case 'none': return value['record'] === undefined && value['value'] === undefined && value['sequence'] === undefined && value['validUntil'] === undefined
    case 'ended': return value['record'] === undefined && value['value'] === undefined && isCount(value['validUntil'])
    default: return false
  }
}

/** The success of one of the four reads: what its kind promises, and no more. */
export function isIpfsReadShape (kind: 'ipfs-stat' | 'ipfs-block' | 'ipfs-providers' | 'ipns-record', reply: Record<string, unknown>): boolean {
  switch (kind) {
    case 'ipfs-stat': return (reply['kind'] === 'file' || reply['kind'] === 'directory') && isCount(reply['size'])
    case 'ipfs-block': return reply['bytes'] instanceof Uint8Array && reply['bytes'].length <= MAX_BLOCK_BYTES
    case 'ipfs-providers': return isProviders(reply['providers'])
    case 'ipns-record': return isRecordAnswer(reply['answer'])
  }
}
