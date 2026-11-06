// What a page's code asks Orivon's own IPFS node to announce and to name (`IPFS_0_2`'s `provide`, `unprovide`, `published`, `keyCreate` and
// `namePublish`): a root the asking principal keeps, announced to the network from this computer, and an IPNS name that points at it. Every
// request is for the partition of the principal that asked, and the node refuses a root or a key that partition does not hold. The host
// trusts the node for announcing and for nothing else: it checks the shape of every answer, and a node that does not advertise `provide` or
// `ipns` in `x-orivon-node-features` (it was started with no relay to be reached through) answers `unavailable`.

import { canonicalCid, codeFailure } from './code-reads.js'
import { fail, isCount, isFailure, jsonOf, prepare, statusFailure } from './ipfs-keep.js'
import type { KeepDeps, Prepared } from './ipfs-keep.js'
import { KEY_LABEL, MAX_KEYS, MAX_PROVIDED } from './keep-protocol.js'
import type { IpfsKey, IpfsProvided, IpfsPublishOp, IpfsPublished } from './keep-protocol.js'
import type { CodeReply, HostRequest } from './protocol.js'

type Publish = Extract<HostRequest, { kind: 'ipfs-publish' }>

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** A name as the node makes it: the base36 CID of the key, `k51...`. */
const IPNS_NAME = /^k[0-9a-z]{40,80}$/u
const nameOf = (value: unknown): string | undefined => typeof value === 'string' && IPNS_NAME.test(value) ? value : undefined
const cidOf = (value: unknown): string | undefined => typeof value === 'string' ? canonicalCid(value) : undefined
const timeOf = (value: unknown): number | null | undefined => value === null ? null : isCount(value) ? value : undefined

const unexpected = (what: string): CodeReply<never> => fail('unavailable', `the node answered ${what} with something unexpected`)

/** The operation's refusal when its arguments are no content id or key label, or undefined. */
function refusal (publish: IpfsPublishOp): string | undefined {
  if ('cid' in publish && canonicalCid(publish.cid) === undefined) return 'the CID is not a base32 CIDv1'
  if ('label' in publish && !KEY_LABEL.test(publish.label)) return 'a key label is 1 to 64 letters, digits, dots, hyphens or underscores'
  return undefined
}

function providedOf (value: unknown): IpfsProvided | undefined {
  if (!isRecord(value)) return undefined
  const cid = cidOf(value['cid'])
  const announced = timeOf(value['announced'])
  return cid === undefined || announced === undefined ? undefined : { cid, announced }
}

function keyOf (value: unknown): IpfsKey | undefined {
  if (!isRecord(value) || typeof value['label'] !== 'string' || !KEY_LABEL.test(value['label'])) return undefined
  const name = nameOf(value['name'])
  const cid = value['cid'] === null ? null : cidOf(value['cid'])
  const sequence = timeOf(value['sequence'])
  const published = timeOf(value['published'])
  return name === undefined || cid === undefined || sequence === undefined || published === undefined ? undefined : { label: value['label'], name, cid, sequence, published }
}

/** The list `items` names in the node's answer, each element read by `read`, or undefined when it is not a list within `max` of what it should be. */
function listOf<T> (items: unknown, read: (item: unknown) => T | undefined, max: number): T[] | undefined {
  if (!Array.isArray(items) || items.length > max) return undefined
  const kept = items.map(read)
  return kept.every((item) => item !== undefined) ? kept as T[] : undefined
}

/** Sends one operation to the node and reads its answer. `ready` is the node, up and able to do what the operation needs. */
async function send (publish: IpfsPublishOp, ready: Prepared): Promise<CodeReply<{ published: IpfsPublished }>> {
  const get = async (path: string): Promise<Response> => await ready.write(`${ready.endpoint}${path}`, { method: 'GET', headers: ready.headers, signal: ready.signal })
  const post = async (path: string, body: unknown): Promise<Response> => await ready.write(`${ready.endpoint}${path}`, { method: 'POST', headers: { ...ready.headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ready.signal })
  switch (publish.op) {
    case 'provide': {
      const cid = canonicalCid(publish.cid) ?? ''
      const response = await ready.write(`${ready.endpoint}/orivon/provide/${cid}`, { method: 'POST', headers: ready.headers, signal: ready.signal })
      if (!response.ok) return await statusFailure(response, 'the content')
      const answer = await jsonOf(response)
      if (!isRecord(answer) || cidOf(answer['cid']) !== cid || !isCount(answer['blocks']) || !isCount(answer['bytes'])) return unexpected('an announce')
      return { ok: true, published: { op: 'provide', cid, blocks: answer['blocks'], bytes: answer['bytes'] } }
    }
    case 'unprovide': {
      const cid = canonicalCid(publish.cid) ?? ''
      const response = await ready.write(`${ready.endpoint}/orivon/provide/${cid}`, { method: 'DELETE', headers: ready.headers, signal: ready.signal })
      if (!response.ok) return await statusFailure(response, 'the announce')
      await response.body?.cancel()
      return { ok: true, published: { op: 'unprovide', cid } }
    }
    case 'provided': {
      const response = await get('/orivon/provided')
      if (!response.ok) return await statusFailure(response, 'the list')
      const answer = await jsonOf(response)
      const provided = isRecord(answer) ? listOf(answer['provided'], providedOf, MAX_PROVIDED) : undefined
      if (!isRecord(answer) || provided === undefined || typeof answer['reachable'] !== 'boolean') return unexpected('the list of announced content')
      return { ok: true, published: { op: 'provided', provided, reachable: answer['reachable'] } }
    }
    case 'key-create': {
      const response = await post('/orivon/ipns/keys', { label: publish.label })
      if (!response.ok) return await statusFailure(response, 'the key')
      const answer = await jsonOf(response)
      const name = isRecord(answer) ? nameOf(answer['name']) : undefined
      if (!isRecord(answer) || answer['label'] !== publish.label || name === undefined) return unexpected('a new key')
      return { ok: true, published: { op: 'key-create', label: publish.label, name } }
    }
    case 'keys': {
      const response = await get('/orivon/ipns/keys')
      if (!response.ok) return await statusFailure(response, 'the list')
      const answer = await jsonOf(response)
      const keys = isRecord(answer) ? listOf(answer['keys'], keyOf, MAX_KEYS) : undefined
      if (keys === undefined) return unexpected('the list of keys')
      return { ok: true, published: { op: 'keys', keys } }
    }
    case 'name-publish': {
      const cid = canonicalCid(publish.cid) ?? ''
      const response = await post('/orivon/ipns/publish', { label: publish.label, cid })
      if (!response.ok) return await statusFailure(response, 'the name')
      const answer = await jsonOf(response)
      const name = isRecord(answer) ? nameOf(answer['name']) : undefined
      if (!isRecord(answer) || name === undefined || cidOf(answer['cid']) !== cid || !isCount(answer['sequence']) || !isCount(answer['peers'])) return unexpected('a name')
      return { ok: true, published: { op: 'name-publish', name, cid, sequence: answer['sequence'], peers: answer['peers'] } }
    }
  }
}

/** The feature of the node each operation needs: announcing for the routes of a root, naming for the routes of a key. */
const needs = (publish: IpfsPublishOp): 'provide' | 'ipns' => publish.op === 'provide' || publish.op === 'unprovide' || publish.op === 'provided' ? 'provide' : 'ipns'

export async function ipfsPublish (request: Publish, deps: KeepDeps, cancelled?: AbortSignal): Promise<CodeReply<{ published: IpfsPublished }>> {
  const { publish } = request
  const refused = refusal(publish)
  if (refused !== undefined) return fail('refused', refused)
  const ready = await prepare(deps, request.partition, request.route, needs(publish), cancelled, request.deadlineMs)
  if (isFailure(ready)) return ready
  try {
    return await send(publish, ready)
  } catch (error) {
    if (ready.signal.aborted) return fail('unavailable', 'the request was stopped, or did not finish in the time this call was given')
    return codeFailure(error)
  }
}
