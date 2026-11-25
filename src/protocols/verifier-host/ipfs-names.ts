// What a site's code asks of the names the node keeps for it (`IPFS_0_3`'s `namePut`, `nameKept`, `nameUnkeep` and `peerAddresses`): a record its key signed, put to the network
// once or put again as long as Orivon runs, the names the site keeps, and where the node can be dialled. The host checks the record itself (the key of the name signed it,
// it has not ended), keeps the one book of names every site and every read keeps (`kept-names.ts`), and trusts the node to put and for nothing else. No key is handed in and
// none signs: the browser puts the record the key holder made.

import { unmarshalIPNSRecord } from 'ipns'
import { checkSignedRecord } from '../ipfs/ipns-record-check.js'
import { putNameOf } from '../ipfs/put-name.js'
import { publicAddresses } from '../ipfs-node/dialable-addresses.js'
import { fail, isCount, isFailure, jsonOf, prepare, statusFailure } from './ipfs-keep.js'
import type { KeepDeps } from './ipfs-keep.js'
import { SITE_PUT_FEATURES } from './ipns-keeping.js'
import type { SiteNames } from './ipns-keeping.js'
import { INTERNAL_PARTITION, MAX_KEEP_EVERY_SECONDS, MAX_KEPT_LISTED, MAX_PEER_ADDRESS, MAX_PEER_ADDRESSES, MAX_SITE_KEPT, MIN_KEEP_EVERY_SECONDS } from './keep-protocol.js'
import type { IpfsKept, IpfsPublishOp, IpfsPublished } from './keep-protocol.js'
import { codeFailure } from './code-reads.js'
import type { CodeReply, HostRequest } from './protocol.js'

type Publish = Extract<HostRequest, { kind: 'ipfs-publish' }>
type Answer = Promise<CodeReply<{ published: IpfsPublished }>>

/** How long the node is given to say what a kept name has done, which a list shows beside what the host holds and never waits long for. */
const STATE_MS = 5_000

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** A number a page can be told: past 2^53 a sequence has no exact number, and is left out. */
const safe = (value: bigint): number | undefined => value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined
const PEER = /^[A-Za-z0-9]{8,100}$/u

/** The operations this file answers: the names a site keeps, and where the node can be dialled. */
export type NameOp = Extract<IpfsPublishOp, { readonly op: 'name-put' | 'name-kept' | 'name-unkeep' | 'name-forget' | 'peer-addresses' }>
export const isNameOp = (publish: IpfsPublishOp): publish is NameOp => publish.op === 'name-put' || publish.op === 'name-kept' || publish.op === 'name-unkeep' || publish.op === 'name-forget' || publish.op === 'peer-addresses'

async function put (request: Publish, deps: KeepDeps, names: SiteNames, cancelled: AbortSignal | undefined): Answer {
  const { publish } = request
  if (publish.op !== 'name-put') return fail('refused', 'not a put')
  const { record, every } = publish
  const name = putNameOf(publish.name)
  if (name === undefined) return fail('refused', 'the name is not an IPNS key in its canonical base36 spelling')
  if (!(record instanceof Uint8Array)) return fail('refused', 'the record is not bytes')
  if (every !== undefined && !(Number.isSafeInteger(every) && every >= MIN_KEEP_EVERY_SECONDS && every <= MAX_KEEP_EVERY_SECONDS)) return fail('refused', `a name is put again every ${String(MIN_KEEP_EVERY_SECONDS)} to ${String(MAX_KEEP_EVERY_SECONDS)} seconds`)
  const checked = await checkSignedRecord(name, record)
  if (!checked.ok) return fail('refused', checked.reason)
  const { sequence, validUntil } = checked.record
  if (every !== undefined) {
    const room = names.room(request.keys, name)
    if (room === 'site-full') return fail('limit', `a site keeps at most ${String(MAX_SITE_KEPT)} names`)
    if (room === 'node-full') return fail('limit', 'the node keeps as many records as it can')
  }
  const highest = names.highest(name)
  const seen = highest === undefined ? undefined : safe(highest)
  if (highest !== undefined && sequence < highest) return { ok: true, published: { op: 'name-put', verdict: 'stale', ...(seen !== undefined && { highest: seen }) } }
  const ready = await prepare(deps, INTERNAL_PARTITION, request.route, SITE_PUT_FEATURES, cancelled, request.deadlineMs)
  if (isFailure(ready)) return ready
  try {
    const body = { name, record: Buffer.from(record).toString('base64'), republishSeconds: names.everyFor(request.keys, name, every) ?? 0, background: true }
    const response = await ready.write(`${ready.endpoint}/orivon/ipns/put`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ready.signal })
    if (response.status === 409) {
      const said = await jsonOf(response).catch(() => undefined)
      const newer = isRecord(said) && isCount(said['highest']) ? said['highest'] : undefined
      return { ok: true, published: { op: 'name-put', verdict: 'stale', ...(newer !== undefined && { highest: newer }) } }
    }
    // A 400 is the node saying the record does not verify, which the host has checked: the page's to fix.
    if (response.status === 400) {
      await response.body?.cancel()
      return fail('refused', 'the node would not take that record')
    }
    if (!response.ok) return await statusFailure(response, 'the record')
    const said = await jsonOf(response)
    if (!isRecord(said) || !isCount(said['sequence']) || BigInt(said['sequence']) !== sequence || !isCount(said['peers']) || (said['put'] !== 'done' && said['put'] !== 'pending')) return fail('unavailable', 'the node answered a put with something unexpected')
    const checkedBy = said['sequenceChecked'] === 'local' ? 'local' : 'network'
    names.keep(request.keys, name, record, sequence, validUntil, every)
    const exact = safe(sequence)
    return { ok: true, published: { op: 'name-put', verdict: 'ok', ...(exact !== undefined && { sequence: exact }), validUntil, checked: checkedBy, put: said['put'], ...(said['put'] === 'done' && { peers: said['peers'] }) } }
  } catch (error) {
    if (ready.signal.aborted) return fail('unavailable', 'the put was stopped, or did not finish in the time this call was given')
    return codeFailure(error)
  }
}

/** What the node says it has done with each name it keeps: when a peer last took it and how many hold it. Whatever it cannot say is left out. */
async function stateOf (request: Publish, deps: KeepDeps, cancelled: AbortSignal | undefined): Promise<Map<string, { readonly published?: number, readonly peers?: number }>> {
  const state = new Map<string, { readonly published?: number, readonly peers?: number }>()
  try {
    const ready = await prepare(deps, INTERNAL_PARTITION, request.route, 'ipns-put', cancelled, STATE_MS)
    if (isFailure(ready)) return state
    const response = await ready.write(`${ready.endpoint}/orivon/ipns/kept`, { method: 'GET', headers: {}, signal: ready.signal })
    if (!response.ok) { await response.body?.cancel(); return state }
    const said = await jsonOf(response)
    for (const entry of isRecord(said) && Array.isArray(said['kept']) ? said['kept'] : []) {
      if (!isRecord(entry) || typeof entry['name'] !== 'string') continue
      const { published, peers } = entry
      state.set(entry['name'], { ...(isCount(published) && published > 0 && { published }), ...(isCount(peers) && { peers }) })
    }
  } catch {
    // The list is what the host holds; the node's state only adds to it.
  }
  return state
}

async function kept (request: Publish, deps: KeepDeps, names: SiteNames, cancelled: AbortSignal | undefined): Answer {
  const mine = names.kept(request.keys).sort((a, b) => a.name < b.name ? -1 : 1).slice(0, MAX_KEPT_LISTED)
  const state = mine.length === 0 ? new Map() : await stateOf(request, deps, cancelled)
  const listed = mine.flatMap((keep): IpfsKept[] => {
    if (keep.bytes === undefined) return []
    const value = unmarshalIPNSRecord(keep.bytes).value
    const sequence = safe(keep.sequence)
    return [{ name: keep.name, value, ...(sequence !== undefined && { sequence }), validUntil: keep.validUntil, every: keep.every, ...state.get(keep.name) }]
  })
  return { ok: true, published: { op: 'name-kept', kept: listed } }
}

async function addresses (request: Publish, deps: KeepDeps, cancelled: AbortSignal | undefined): Answer {
  const ready = await prepare(deps, INTERNAL_PARTITION, request.route, 'addresses', cancelled, request.deadlineMs)
  if (isFailure(ready)) return ready
  try {
    const response = await ready.write(`${ready.endpoint}/orivon/addresses`, { method: 'GET', headers: {}, signal: ready.signal })
    if (!response.ok) return await statusFailure(response, 'the addresses')
    const said = await jsonOf(response)
    if (!isRecord(said) || typeof said['peer'] !== 'string' || !PEER.test(said['peer']) || !Array.isArray(said['addresses'])) return fail('unavailable', 'the node answered its addresses with something unexpected')
    return { ok: true, published: { op: 'peer-addresses', peer: said['peer'], addresses: publicAddresses(said['addresses'], said['peer'], MAX_PEER_ADDRESSES, MAX_PEER_ADDRESS) } }
  } catch (error) {
    if (ready.signal.aborted) return fail('unavailable', 'the request was stopped, or did not finish in the time this call was given')
    return codeFailure(error)
  }
}

/** Answers one of the name operations for the site whose key scope is `request.keys`. */
export async function ipfsNames (request: Publish, deps: KeepDeps, names: SiteNames | undefined, cancelled?: AbortSignal): Answer {
  const { publish } = request
  if (publish.op === 'peer-addresses') return await addresses(request, deps, cancelled)
  if (names === undefined) return fail('unavailable', 'the host keeps no names for sites')
  switch (publish.op) {
    case 'name-put': return await put(request, deps, names, cancelled)
    case 'name-kept': return await kept(request, deps, names, cancelled)
    case 'name-unkeep': {
      const name = putNameOf(publish.name)
      return name === undefined ? fail('refused', 'the name is not an IPNS key in its canonical base36 spelling') : { ok: true, published: { op: 'name-unkeep', kept: names.unkeep(request.keys, name) } }
    }
    case 'name-forget': return { ok: true, published: { op: 'name-forget', count: names.forget(request.keys) } }
    default: return fail('refused', 'not a name operation')
  }
}
