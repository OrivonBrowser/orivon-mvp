// What a site's code asks Orivon's IPFS node to announce and to name (`IPFS_0_2`'s `provide`, `unprovide`, `published`, `keyCreate` and `namePublish`): a root the asking space keeps, announced to the network from this
// computer, and an IPNS name that points at it. A root is in the space of the site that asks (`x-orivon-partition`) and a key under the site's id (`x-orivon-keys`, which only the key operations send, and which is the
// call's `siteId` as it is: it does not change when cached data is cleared, so the keys the node holds already stay in reach). The node refuses a root or a key the space or the id does not hold. This page trusts the node
// for announcing and for nothing else: it checks the shape of every answer, and a node that does not advertise `provide`, or `ipns` and `sealed-keys` for a key, answers `unavailable`. Also here is what the page asks of the
// node itself, which no site can ask: what it holds, and the removal of a key.
import { publicAddresses } from '../../../protocols/ipfs-node/dialable-addresses.js'
import { PUNCH_STATES } from '../../../protocols/ipfs-node/reach.js'
import type { PunchState } from '../../../protocols/ipfs-node/reach.js'
import { KEYS_HEADER } from '../../../protocols/ipfs-node/protocol.js'
import { KEY_LABEL, KEY_MODES, MAX_KEYS, MAX_NAME_LIFETIME_SECONDS, MAX_ORIGIN, MAX_ORIGINS, MAX_PEER_ADDRESS, MAX_PEER_ADDRESSES, MAX_PROVIDED } from '../../../protocols/verifier-host/keep-protocol.js'
import type { IpfsKey, IpfsProvided, IpfsPublished, IpfsPublishing, IpfsPunching, KeyMode } from '../../../protocols/verifier-host/keep-protocol.js'
import type { NodeFeature } from '../../../protocols/verifier-host/keep-words.js'
import { readCapped } from '../../../protocols/gateways/gateways.js'
import type { CodeReply } from '../../../protocols/verifier-host/protocol.js'
import { SPACE, canonicalCid, codeFailure } from './read.js'
import { fail, isCount, isFailure, jsonOf, prepare, statusFailure } from './keep.js'
import type { KeepDeps } from './keep.js'

/** What the page asks of the node for a site: the operations a call can make (`provide` .. `name-publish`), and the two the page makes for itself (`publishing`, `key-delete`). */
export type NodeOp =
  | { readonly op: 'provide', readonly cid: string }
  | { readonly op: 'unprovide', readonly cid: string }
  | { readonly op: 'provided' }
  | { readonly op: 'key-create', readonly label: string }
  | { readonly op: 'keys' }
  | { readonly op: 'key-delete', readonly label: string }
  | { readonly op: 'name-publish', readonly label: string, readonly cid: string, readonly lifetimeSeconds?: number }
  | { readonly op: 'publishing' }

export interface NodeRequest {
  /** The space of the site (`IntegrationCallContext.partition`); none for the node's state, which is no site's. */
  readonly space?: string | undefined
  /** The id of the site (`IntegrationCallContext.siteId`), which the key operations need and nothing else does. */
  readonly siteId?: string | undefined
  readonly op: NodeOp
  readonly deadlineMs?: number | undefined
  readonly cancelled?: AbortSignal | undefined
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** A name as the node makes it: the base36 CID of the key, `k51...`. */
const IPNS_NAME = /^k[0-9a-z]{40,80}$/u
const nameOf = (value: unknown): string | undefined => typeof value === 'string' && IPNS_NAME.test(value) ? value : undefined
const cidOf = (value: unknown): string | undefined => typeof value === 'string' ? canonicalCid(value) : undefined
const timeOf = (value: unknown): number | null | undefined => value === null ? null : isCount(value) ? value : undefined
const unexpected = (what: string): CodeReply<never> => fail('unavailable', `the node answered ${what} with something unexpected`)

const isKeyOp = (op: NodeOp): boolean => op.op === 'key-create' || op.op === 'keys' || op.op === 'name-publish' || op.op === 'key-delete'

/** How far short of the lifetime asked a record's end may fall before the node is held not to have kept its word: the time the node takes to answer. */
const LIFETIME_SLACK_SECONDS = 300
/** The most of a node's 503 that is read to see whether it says its keys are locked. */
const MAX_LOCKED_BYTES = 1024

/** What a node's status says about a key request that did not succeed: a 503 that says the key file is locked is `unavailable` like any 503, and the node answers it again until the right secret is given at a start. */
async function keyFailure (response: Response, what: string): Promise<CodeReply<never>> {
  if (response.status !== 503) return await statusFailure(response, what)
  const page = await readCapped(response, MAX_LOCKED_BYTES).then((bytes) => new TextDecoder().decode(bytes), () => '')
  return fail('unavailable', /"error"\s*:\s*"keys-locked"/.test(page) ? 'the node cannot open the keys it keeps' : `the node answered 503 to ${what}`)
}

const ORIGIN = /^\/[\x21-\x7e]+$/u
function originsOf (value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((origin): origin is string => typeof origin === 'string' && origin.length <= MAX_ORIGIN && ORIGIN.test(origin)).slice(0, MAX_ORIGINS)
}

function providedOf (value: unknown): IpfsProvided | undefined {
  if (!isRecord(value)) return undefined
  const cid = cidOf(value['cid'])
  const announced = timeOf(value['announced'])
  if (cid === undefined || announced === undefined) return undefined
  const origins = originsOf(value['origins'])
  return origins.length === 0 ? { cid, announced } : { cid, announced, origins }
}

function keyOf (value: unknown): IpfsKey | undefined {
  if (!isRecord(value) || typeof value['label'] !== 'string' || !KEY_LABEL.test(value['label'])) return undefined
  const name = nameOf(value['name'])
  const cid = value['cid'] === null ? null : cidOf(value['cid'])
  const sequence = timeOf(value['sequence'])
  const published = timeOf(value['published'])
  return name === undefined || cid === undefined || sequence === undefined || published === undefined ? undefined : { label: value['label'], name, cid, sequence, published }
}

/** A word the node gave for punching: one this build cannot read is `checking`, which claims nothing, so a newer node's state never reads as a way in. */
const punchWordOf = (value: unknown): PunchState => typeof value === 'string' && (PUNCH_STATES as readonly string[]).includes(value) ? value as PunchState : 'checking'
const punchOf = (value: unknown): PunchState | undefined => value === undefined || value === 'off' ? undefined : punchWordOf(value)

function punchingOf (value: unknown): IpfsPunching | undefined {
  if (!isRecord(value)) return undefined
  const { relaysKnown, relaysHeld, punched, failed } = value
  if (!isCount(relaysKnown) || !isCount(relaysHeld) || !isCount(punched) || !isCount(failed)) return undefined
  return { state: punchWordOf(value['state']), relaysKnown, relaysHeld, punched, failed }
}

function publishingOf (value: unknown): IpfsPublishing | undefined {
  if (!isRecord(value)) return undefined
  const { keys, plainLeft, roots, names, republishes } = value
  if (typeof keys !== 'string' || !(KEY_MODES as readonly string[]).includes(keys) || typeof plainLeft !== 'boolean' || !isCount(roots) || !isCount(names) || !isRecord(republishes)) return undefined
  const { ok, failed, skipped } = republishes
  const noPeer = republishes['no-peer']
  if (!isCount(ok) || !isCount(noPeer) || !isCount(failed) || !isCount(skipped)) return undefined
  const punch = punchingOf(value['punch'])
  return { op: 'publishing', keys: keys as KeyMode, plainLeft, roots, names, republishes: { ok, 'no-peer': noPeer, failed, skipped }, ...(punch === undefined ? {} : { punch }) }
}

function listOf<T> (items: unknown, read: (item: unknown) => T | undefined, max: number): T[] | undefined {
  if (!Array.isArray(items) || items.length > max) return undefined
  const kept = items.map(read)
  return kept.every((item) => item !== undefined) ? kept as T[] : undefined
}

/** The features of the node each operation needs: announcing for the routes of a root, naming for the routes of a key, which are kept sealed (and, for a lifetime the site named, a node that makes a record valid for it), and naming for the node's state. */
function needs (op: NodeOp): NodeFeature | readonly NodeFeature[] {
  if (op.op === 'provide' || op.op === 'unprovide' || op.op === 'provided') return 'provide'
  if (op.op === 'name-publish' && op.lifetimeSeconds !== undefined) return ['ipns', 'sealed-keys', 'ipns-lifetime']
  return isKeyOp(op) ? ['ipns', 'sealed-keys'] : 'ipns'
}

/** The operation's refusal when its arguments are no content id or key label, or the id is none the browser hands, or undefined. */
function refusal (request: NodeRequest): string | undefined {
  const { op } = request
  if (op.op === 'publishing') return undefined
  if (isKeyOp(op) && (request.siteId === undefined || !SPACE.test(request.siteId))) return 'keys are kept only for the site that asks'
  if ('cid' in op && canonicalCid(op.cid) === undefined) return 'the CID is not a base32 CIDv1'
  if ('label' in op && (!KEY_LABEL.test(op.label) || op.label === '.' || op.label === '..')) return 'a key label is 1 to 64 letters, digits, dots, hyphens or underscores'
  if (op.op === 'name-publish' && op.lifetimeSeconds !== undefined && !(Number.isSafeInteger(op.lifetimeSeconds) && op.lifetimeSeconds >= 1 && op.lifetimeSeconds <= MAX_NAME_LIFETIME_SECONDS)) return `a name's lifetime is 1 to ${String(MAX_NAME_LIFETIME_SECONDS)} seconds`
  return undefined
}

/** Sends one operation to the node and reads its answer; `ready` is the node, up and able to do what the operation needs. */
async function send (deps: KeepDeps, op: NodeOp, headers: Readonly<Record<string, string>>, endpoint: string, signal: AbortSignal, advertised: readonly string[]): Promise<CodeReply<{ published: IpfsPublished }>> {
  const get = async (path: string): Promise<Response> => await deps.send(`${endpoint}${path}`, { method: 'GET', headers, signal })
  const post = async (path: string, body: unknown): Promise<Response> => await deps.send(`${endpoint}${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  switch (op.op) {
    case 'provide': {
      const cid = canonicalCid(op.cid) ?? ''
      const response = await deps.send(`${endpoint}/orivon/provide/${cid}`, { method: 'POST', headers, signal })
      if (!response.ok) return await statusFailure(response, 'the content')
      const answer = await jsonOf(response)
      if (!isRecord(answer) || cidOf(answer['cid']) !== cid || !isCount(answer['blocks']) || !isCount(answer['bytes'])) return unexpected('an announce')
      return { ok: true, published: { op: 'provide', cid, blocks: answer['blocks'], bytes: answer['bytes'] } }
    }
    case 'unprovide': {
      const cid = canonicalCid(op.cid) ?? ''
      const response = await deps.send(`${endpoint}/orivon/provide/${cid}`, { method: 'DELETE', headers, signal })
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
      const punch = punchOf(answer['punch'])
      return { ok: true, published: { op: 'provided', provided, reachable: answer['reachable'], ...(punch === undefined ? {} : { punch }) } }
    }
    case 'key-create': {
      const response = await post('/orivon/ipns/keys', { label: op.label })
      if (!response.ok) return await keyFailure(response, 'the key')
      const answer = await jsonOf(response)
      const name = isRecord(answer) ? nameOf(answer['name']) : undefined
      if (!isRecord(answer) || answer['label'] !== op.label || name === undefined) return unexpected('a new key')
      return { ok: true, published: { op: 'key-create', label: op.label, name } }
    }
    case 'keys': {
      const response = await get('/orivon/ipns/keys')
      if (!response.ok) return await keyFailure(response, 'the list')
      const answer = await jsonOf(response)
      const keys = isRecord(answer) ? listOf(answer['keys'], keyOf, MAX_KEYS) : undefined
      if (keys === undefined) return unexpected('the list of keys')
      return { ok: true, published: { op: 'keys', keys } }
    }
    case 'key-delete': {
      const response = await deps.send(`${endpoint}/orivon/ipns/keys/${encodeURIComponent(op.label)}`, { method: 'DELETE', headers, signal })
      if (!response.ok) return await keyFailure(response, 'the key')
      const answer = await jsonOf(response).catch(() => undefined)
      if (!isRecord(answer) || answer['label'] !== op.label || answer['deleted'] !== true) return unexpected('a key removal')
      return { ok: true, published: { op: 'key-delete', label: op.label } }
    }
    case 'name-publish': {
      const cid = canonicalCid(op.cid) ?? ''
      // A node that says it can answers once the record is signed and kept and a first peer took it, or a short wait ended, and goes on with the walk; one that does not waits for all of it.
      const early = advertised.includes('ipns-publish-background')
      const response = await post('/orivon/ipns/publish', { label: op.label, cid, ...(op.lifetimeSeconds !== undefined && { lifetimeSeconds: op.lifetimeSeconds }), ...(early && { background: true }) })
      if (!response.ok) return await keyFailure(response, 'the name')
      const answer = await jsonOf(response)
      const name = isRecord(answer) ? nameOf(answer['name']) : undefined
      if (!isRecord(answer) || name === undefined || cidOf(answer['cid']) !== cid || !isCount(answer['sequence']) || !isCount(answer['peers'])) return unexpected('a name')
      const put = answer['put'] === 'done' || answer['put'] === 'pending' ? answer['put'] : undefined
      if (early && put === undefined) return unexpected('a name')
      // A node that was asked for a lifetime says when the record ends, and the page does not tell the site its name lasts longer than the node said.
      if (op.lifetimeSeconds !== undefined && (!isCount(answer['validUntil']) || answer['validUntil'] < Date.now() / 1000 + op.lifetimeSeconds - LIFETIME_SLACK_SECONDS)) return unexpected('a name whose record ends sooner than asked')
      return { ok: true, published: { op: 'name-publish', name, cid, sequence: answer['sequence'], peers: answer['peers'], ...(early && put !== undefined && { put }) } }
    }
    case 'publishing': {
      const response = await get('/orivon/publishing')
      if (!response.ok) return await statusFailure(response, 'the state')
      const publishing = publishingOf(await jsonOf(response))
      return publishing === undefined ? unexpected('its publishing state') : { ok: true, published: publishing }
    }
  }
}

export interface PublishOps {
  /** One operation of a site, or of the page itself (`publishing`, `key-delete`), against the node. */
  readonly run: (request: NodeRequest) => Promise<CodeReply<{ published: IpfsPublished }>>
  /** Where the node says it can be dialled: its peer id and public addresses, from the node's own answer. */
  readonly addresses: (cancelled?: AbortSignal, deadlineMs?: number) => Promise<CodeReply<{ peer: string, addresses: readonly string[] }>>
}

const PEER = /^[A-Za-z0-9]{8,100}$/u

export function createPublishOps (deps: KeepDeps): PublishOps {
  return {
    async run (request) {
      const refused = refusal(request)
      if (refused !== undefined) return fail('refused', refused)
      const { op } = request
      // The node's state is a question to the node and no site's: it is sent no space and no scope.
      const ready = await prepare(deps, request.space, needs(op), request.cancelled, request.deadlineMs, request.space === undefined && (op.op === 'publishing' || op.op === 'keys' || op.op === 'key-delete') ? { anonymous: true } : {})
      if (isFailure(ready)) return ready
      // A site's id goes only with a key operation: the node keeps a key under it, and a root under the space.
      const headers = op.op === 'publishing' ? {} : isKeyOp(op) ? { ...ready.headers, [KEYS_HEADER]: request.siteId as string } : ready.headers
      try {
        return await send(deps, op, headers, ready.endpoint, ready.signal, ready.advertised)
      } catch (error) {
        if (ready.signal.aborted) return fail('unavailable', 'the request was stopped, or did not finish in the time this call was given')
        return codeFailure(error)
      }
    },
    async addresses (cancelled, deadlineMs) {
      const ready = await prepare(deps, undefined, 'addresses', cancelled, deadlineMs, { anonymous: true })
      if (isFailure(ready)) return ready
      try {
        const response = await deps.send(`${ready.endpoint}/orivon/addresses`, { method: 'GET', headers: {}, signal: ready.signal })
        if (!response.ok) return await statusFailure(response, 'the addresses')
        const said = await jsonOf(response)
        if (!isRecord(said) || typeof said['peer'] !== 'string' || !PEER.test(said['peer']) || !Array.isArray(said['addresses'])) return fail('unavailable', 'the node answered its addresses with something unexpected')
        return { ok: true, peer: said['peer'], addresses: publicAddresses(said['addresses'], said['peer'], MAX_PEER_ADDRESSES, MAX_PEER_ADDRESS) }
      } catch (error) {
        if (ready.signal.aborted) return fail('unavailable', 'the request was stopped, or did not finish in the time this call was given')
        return codeFailure(error)
      }
    }
  }
}
