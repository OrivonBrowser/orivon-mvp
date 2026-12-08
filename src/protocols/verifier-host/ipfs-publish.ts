// What a page's code asks Orivon's own IPFS node to announce and to name (`IPFS_0_2`'s `provide`, `unprovide`, `published`, `keyCreate` and
// `namePublish`): a root the asking principal keeps, announced to the network from this computer, and an IPNS name that points at it. A root is
// the partition of the principal that asked, a key its key scope (`x-orivon-keys`, which only the key operations send), and the node refuses
// a root or a key that partition or scope does not hold. The host trusts the node for announcing and for nothing else: it checks the shape of
// every answer, and a node that does not advertise `provide`, or `ipns` and `sealed-keys` for a key (it was started with no relay to be reached
// through, or is a build that keeps keys in plain) in `x-orivon-node-features` answers `unavailable`. Also here are the browser's own operations, which no
// page can ask: its question of the node, what it holds and how its keys are kept (it names no partition's keys and sends no scope), and the removal of a key.

import { readCapped } from '../gateways/gateways.js'
import { PUNCH_STATES } from '../ipfs-node/reach.js'
import type { PunchState } from '../ipfs-node/reach.js'
import { KEYS_HEADER } from '../ipfs-node/protocol.js'
import { CODE_PARTITION, canonicalCid, codeFailure } from './code-reads.js'
import { fail, isCount, isFailure, jsonOf, prepare, statusFailure } from './ipfs-keep.js'
import { ipfsNames, isNameOp } from './ipfs-names.js'
import type { NameOp } from './ipfs-names.js'
import type { SiteNames } from './ipns-keeping.js'
import type { Feature, KeepDeps, Prepared } from './ipfs-keep.js'
import { KEY_LABEL, KEY_MODES, MAX_KEYS, MAX_NAME_LIFETIME_SECONDS, MAX_ORIGIN, MAX_ORIGINS, MAX_PROVIDED } from './keep-protocol.js'
import type { IpfsKey, IpfsProvided, IpfsPublishOp, IpfsPublished, IpfsPublishing, IpfsPunching, KeyMode } from './keep-protocol.js'
import { keyScopeOf } from './partition-key.js'
import type { CodeReply, HostRequest } from './protocol.js'

type Publish = Extract<HostRequest, { kind: 'ipfs-publish' }>

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** A name as the node makes it: the base36 CID of the key, `k51...`. */
const IPNS_NAME = /^k[0-9a-z]{40,80}$/u
const nameOf = (value: unknown): string | undefined => typeof value === 'string' && IPNS_NAME.test(value) ? value : undefined
const cidOf = (value: unknown): string | undefined => typeof value === 'string' ? canonicalCid(value) : undefined
const timeOf = (value: unknown): number | null | undefined => value === null ? null : isCount(value) ? value : undefined

const unexpected = (what: string): CodeReply<never> => fail('unavailable', `the node answered ${what} with something unexpected`)

/** The operation's refusal when its arguments are no content id or key label, or the scope it names is no principal's partition, or undefined. */
function refusal (request: Publish): string | undefined {
  const { publish } = request
  if (typeof request.keys !== 'string' || !CODE_PARTITION.test(request.keys)) return 'keys are kept only in the scope of the code that asks'
  if ('cid' in publish && canonicalCid(publish.cid) === undefined) return 'the CID is not a base32 CIDv1'
  if ('label' in publish && !KEY_LABEL.test(publish.label)) return 'a key label is 1 to 64 letters, digits, dots, hyphens or underscores'
  // A key is removed by its label in the path of the request, where these two are not a name but a step up.
  if (publish.op === 'key-delete' && (publish.label === '.' || publish.label === '..')) return 'a key with that label cannot be removed by name'
  if (publish.op === 'name-publish' && publish.lifetimeSeconds !== undefined && !(Number.isSafeInteger(publish.lifetimeSeconds) && publish.lifetimeSeconds >= 1 && publish.lifetimeSeconds <= MAX_NAME_LIFETIME_SECONDS)) return `a name's lifetime is 1 to ${String(MAX_NAME_LIFETIME_SECONDS)} seconds`
  return undefined
}

/** The operations that make, list, use or delete a key: the only ones that send the key scope, and that need a node which keeps its keys sealed. */
const isKeyOperation = (publish: IpfsPublishOp): boolean => publish.op === 'key-create' || publish.op === 'keys' || publish.op === 'name-publish' || publish.op === 'key-delete'

/** How far short of the lifetime asked a record's end may fall before the node is held not to have kept its word: the time the node takes to answer. */
const LIFETIME_SLACK_SECONDS = 300

/** The most of a node's 503 that is read to see whether it says its keys are locked. */
const MAX_LOCKED_BYTES = 1024

/**
 * What a node's status says about a key request that did not succeed. A 503 that says the key file is locked (it was sealed under another secret) is
 * `unavailable` like any 503 and is never repeated here: the node answers it again until the right secret is given at a start.
 */
async function keyFailure (response: Response, what: string): Promise<CodeReply<never>> {
  if (response.status !== 503) return await statusFailure(response, what)
  const page = await readCapped(response, MAX_LOCKED_BYTES).then((bytes) => new TextDecoder().decode(bytes), () => '')
  return fail('unavailable', /"error"\s*:\s*"keys-locked"/.test(page) ? 'the node cannot open the keys it keeps' : `the node answered 503 to ${what}`)
}

/** A multiaddress as text. The addresses are a hint, so what is not one is left out and the list stays. */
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

/** The word of a node that punches, or none for a node that does not: `off`, or no word at all. */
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

/** The list `items` names in the node's answer, each element read by `read`, or undefined when it is not a list within `max` of what it should be. */
function listOf<T> (items: unknown, read: (item: unknown) => T | undefined, max: number): T[] | undefined {
  if (!Array.isArray(items) || items.length > max) return undefined
  const kept = items.map(read)
  return kept.every((item) => item !== undefined) ? kept as T[] : undefined
}

/** Sends one operation to the node and reads its answer. `ready` is the node, up and able to do what the operation needs. */
async function send (publish: Exclude<IpfsPublishOp, NameOp>, ready: Prepared): Promise<CodeReply<{ published: IpfsPublished }>> {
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
      const punch = punchOf(answer['punch'])
      return { ok: true, published: { op: 'provided', provided, reachable: answer['reachable'], ...(punch === undefined ? {} : { punch }) } }
    }
    case 'key-create': {
      const response = await post('/orivon/ipns/keys', { label: publish.label })
      if (!response.ok) return await keyFailure(response, 'the key')
      const answer = await jsonOf(response)
      const name = isRecord(answer) ? nameOf(answer['name']) : undefined
      if (!isRecord(answer) || answer['label'] !== publish.label || name === undefined) return unexpected('a new key')
      return { ok: true, published: { op: 'key-create', label: publish.label, name } }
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
      const response = await ready.write(`${ready.endpoint}/orivon/ipns/keys/${encodeURIComponent(publish.label)}`, { method: 'DELETE', headers: ready.headers, signal: ready.signal })
      if (!response.ok) return await keyFailure(response, 'the key')
      const answer = await jsonOf(response).catch(() => undefined)
      if (!isRecord(answer) || answer['label'] !== publish.label || answer['deleted'] !== true) return unexpected('a key removal')
      return { ok: true, published: { op: 'key-delete', label: publish.label } }
    }
    case 'name-publish': {
      const cid = canonicalCid(publish.cid) ?? ''
      // A node that says it can answers once the record is signed and kept and a first peer took it, or a short wait ended, and goes on with the walk; one that does not waits for all of it.
      const early = ready.advertised.includes('ipns-publish-background')
      const response = await post('/orivon/ipns/publish', { label: publish.label, cid, ...(publish.lifetimeSeconds !== undefined && { lifetimeSeconds: publish.lifetimeSeconds }), ...(early && { background: true }) })
      if (!response.ok) return await keyFailure(response, 'the name')
      const answer = await jsonOf(response)
      const name = isRecord(answer) ? nameOf(answer['name']) : undefined
      if (!isRecord(answer) || name === undefined || cidOf(answer['cid']) !== cid || !isCount(answer['sequence']) || !isCount(answer['peers'])) return unexpected('a name')
      const put = answer['put'] === 'done' || answer['put'] === 'pending' ? answer['put'] : undefined
      if (early && put === undefined) return unexpected('a name')
      // A node that was asked for a lifetime says when the record ends, and the host does not tell the page its name lasts longer than the node said.
      if (publish.lifetimeSeconds !== undefined && (!isCount(answer['validUntil']) || answer['validUntil'] < Date.now() / 1000 + publish.lifetimeSeconds - LIFETIME_SLACK_SECONDS)) return unexpected('a name whose record ends sooner than asked')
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

/** The features of the node each operation needs: announcing for the routes of a root, naming for the routes of a key, which are kept sealed (and, for a lifetime the page named, a node that makes a record valid for it), and naming for the node's state. */
function needs (publish: IpfsPublishOp): Feature | readonly Feature[] {
  if (publish.op === 'provide' || publish.op === 'unprovide' || publish.op === 'provided') return 'provide'
  if (publish.op === 'name-publish' && publish.lifetimeSeconds !== undefined) return ['ipns', 'sealed-keys', 'ipns-lifetime']
  return isKeyOperation(publish) ? ['ipns', 'sealed-keys'] : 'ipns'
}

/** The headers an operation sends: the partition of the principal, and for a key operation the scope its keys are kept under; the node's state takes none. */
function headersOf (request: Publish, ready: Prepared, deps: KeepDeps): Readonly<Record<string, string>> | undefined {
  const { publish } = request
  if (publish.op === 'publishing') return {}
  if (!isKeyOperation(publish)) return ready.headers
  const salt = deps.node?.keyScopeSalt
  return salt === undefined ? undefined : { ...ready.headers, [KEYS_HEADER]: keyScopeOf(salt, request.keys) }
}

export async function ipfsPublish (request: Publish, deps: KeepDeps, cancelled?: AbortSignal, names?: SiteNames): Promise<CodeReply<{ published: IpfsPublished }>> {
  const { publish } = request
  const refused = refusal(request)
  if (refused !== undefined) return fail('refused', refused)
  if (isNameOp(publish)) return await ipfsNames(request, deps, names, cancelled)
  const ready = await prepare(deps, request.partition, request.route, needs(publish), cancelled, request.deadlineMs)
  if (isFailure(ready)) return ready
  const headers = headersOf(request, ready, deps)
  if (headers === undefined) return fail('unavailable', 'the host has no scope to keep keys under')
  try {
    return await send(publish, { ...ready, headers })
  } catch (error) {
    if (ready.signal.aborted) return fail('unavailable', 'the request was stopped, or did not finish in the time this call was given')
    return codeFailure(error)
  }
}
