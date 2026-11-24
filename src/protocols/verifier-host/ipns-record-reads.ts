// What a page's code reads of the signed record of an IPNS name (`IPFS_0_3.nameRecord`): the record as its key signed it, from the node and no one else, and
// what it says, whatever its value is: no content is read and no further name followed, so a name that points at another name, or at content nobody has, still
// answers. The record is proved as `ipns://<key>` proves it (the signature, the end, a sequence never below one seen before); a record that has ended is
// `ended`, and `none` is said only by a node that advertises it checks its 404 (`ipns-not-found-checked`) and answered one.

import { IpnsLookupFailed, resolveIpnsKey } from '../ipfs/ipns.js'
import type { SequenceStore } from '../ipfs/ipns.js'
import { DEFAULT_LIMITS } from '../ipfs/limits.js'
import { codeFailure, codeReadRefusal, readFailure, refuse } from './code-reads.js'
import { fail, isFailure, prepare } from './ipfs-keep.js'
import { ipnsHostOf } from './ipns-reads.js'
import { MAX_CODE_READ_BYTES } from './protocol.js'
import type { NodeReads } from './ipfs-reads.js'
import type { HostReplies, HostRequest } from './protocol.js'
import type { IpnsRecordAnswer } from './ipfs-read-protocol.js'

type IpnsRecord = Extract<HostRequest, { kind: 'ipns-record' }>

/** How long the node may take over one record: its own lookup of a name nobody reached lately, which a node that checks its 404 runs to its end before it says there is none. */
const RECORD_WAIT_MS = 30_000

/** The sequence as a number a page can hold, or none when it is past 2^53: the record's bytes still carry it exactly. */
const sequenceOf = (sequence: bigint): { readonly sequence?: number } => sequence <= BigInt(Number.MAX_SAFE_INTEGER) ? { sequence: Number(sequence) } : {}

/** The end of a record as a count of milliseconds a page can hold; a record whose end is no time at all is no record this read answers. */
const endOf = (validUntil: number): number | undefined => Number.isSafeInteger(validUntil) && validUntil >= 0 ? validUntil : undefined

export async function ipnsRecord (request: IpnsRecord, reads: NodeReads, sequences: SequenceStore, cancelled?: AbortSignal): Promise<HostReplies['ipns-record']> {
  const refusal = codeReadRefusal(request.partition, MAX_CODE_READ_BYTES)
  if (refusal !== undefined) return refuse(refusal)
  const named = ipnsHostOf(request.name)
  if ('refusal' in named) return refuse(named.refusal)
  const ready = await prepare(reads.keep, request.partition, request.route, [], cancelled, request.deadlineMs)
  if (isFailure(ready)) return ready
  const { pool } = reads
  if (pool === undefined) return fail('unavailable', 'IPFS is read from public gateways: the record of a name is read from the IPFS node Orivon runs on this computer')
  const { signal } = ready
  try {
    // Only the node is asked: a name service would learn which name a page looked for, and is not the node's own network.
    const record = await resolveIpnsKey(request.name, ready.read, { pool, nameServices: [] }, sequences, { blockTimeoutMs: RECORD_WAIT_MS, recordTimeoutMs: RECORD_WAIT_MS, hedgeDelayMs: DEFAULT_LIMITS.hedgeDelayMs }, signal, () => {})
    const validUntil = endOf(record.validUntil)
    if (validUntil === undefined) return fail('unverifiable', 'the record names no end the browser can read')
    const answer: IpnsRecordAnswer = { state: 'found', record: record.bytes, value: record.value, ...sequenceOf(record.sequence), validUntil }
    return { ok: true, answer }
  } catch (error) {
    if (!(error instanceof IpnsLookupFailed) || signal.aborted) return readFailure(error, signal)
    const { ended } = error
    if (ended !== undefined) {
      // A record that ended, from a node that never offered one past it, is the newest this browser can know: one older than a sequence seen before is a rollback.
      const floor = sequences.highest(request.name)
      const validUntil = endOf(ended.validUntil)
      if (floor !== undefined && ended.sequence < floor) return fail('unverifiable', `the node offered a record older than one seen before (sequence ${String(ended.sequence)}, after ${String(floor)})`)
      if (validUntil === undefined) return fail('unverifiable', 'the record names no end the browser can read')
      return { ok: true, answer: { state: 'ended', ...sequenceOf(ended.sequence), validUntil } }
    }
    if (error.notFoundBy.includes(ready.endpoint) && ready.advertised.includes('ipns-not-found-checked')) return { ok: true, answer: { state: 'none' } }
    return codeFailure(error)
  }
}
