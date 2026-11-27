// What a page's code asks Orivon's own IPFS node to keep (`IPFS_0_1.add`, `pin`, `unpin`, `pins`, and `IPFS_0_2`'s import of a CAR): bytes
// added to the node, a CID fetched and held, a folder imported, in the partition of the asking principal and nowhere else. The node announces
// nothing. The host trusts it for storing and for nothing else: an added CID is read back from the node alone, through the verifying gatherer,
// and its bytes compared with what was sent before the CID is handed to anyone, an imported root is the one the CAR's own header names and is
// read back the same way, and a node that does not advertise `add`, `pin` or `car` in `x-orivon-node-features` answers `unavailable`.

import { createHash } from 'node:crypto'
import { readCapped } from '../gateways/gateways.js'
import type { Fetch } from '../gateways/gateways.js'
import { carRoot } from '../ipfs/car-root.js'
import { PARTITION_HEADER } from '../ipfs-node/protocol.js'
import { Slots } from '../resolution/slots.js'
import { CODE_PARTITION, canonicalCid, codeFailure, readSiteFile } from './code-reads.js'
import type { DataGatherer } from '../resolution/providers.js'
import type { NodeLink } from './node-link.js'
import { partitionStoreKey } from './partition-key.js'
import { MAX_ADD_BYTES, MAX_IMPORT_BYTES, MAX_PINS, clipMessage } from './protocol.js'
import type { CodeFailure, CodeReply, HostConfig, HostRequest, IpfsImport, IpfsPin, TunnelRoute } from './protocol.js'
import { allowlisted } from './egress.js'
import { CANNOT_KEEP_WORDS, NODE_BUSY_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NODE_FEATURES_HEADER, NOT_ON_NETWORK_WORDS, NO_NODE_WORDS, SPACE_FULL_WORDS, lacksWords } from './keep-words.js'
import type { NodeFeature } from './keep-words.js'
import type { WebFetch } from './egress.js'
import { IPFS_NOT_TUNNELLED } from './tunnel-protocols.js'

/** The most a node's answer to a keep request is read to. */
const MAX_ANSWER_BYTES = 1024 * 1024
const KEEP_DEADLINE_MS = 120_000

/** What the node's `GET /health` names in `x-orivon-node-features` beyond reading: `NodeFeature` says which words there are. */
export type Feature = NodeFeature

/**
 * The node pins one DAG at a time for every partition and answers 429 to a second, so a site that loops pins of content nobody serves would keep
 * the others' pins from ever reaching it. The host gives pins turns instead: a partition has one pin running or waiting, and partitions are
 * served in the order they asked.
 */
export class PinTurns {
  private readonly slot = new Slots(1)
  private readonly queued = new Set<string>()

  /** The result of `pin`, run in `partition`'s turn; undefined when the partition already has a pin running or waiting. Gives up its place in the queue when `signal` aborts. */
  async run (partition: string, pin: () => Promise<Response>, signal: AbortSignal): Promise<Response | undefined> {
    if (this.queued.has(partition)) return undefined
    this.queued.add(partition)
    try {
      return await this.slot.run(pin, signal)
    } finally {
      this.queued.delete(partition)
    }
  }
}

export interface KeepDeps {
  /** Absent when the person reads IPFS from public gateways: there is no node to keep anything. */
  readonly node: HostConfig['ipfsNode']
  readonly link: NodeLink
  /** Reaches the node's endpoint and nothing else. */
  readonly send: WebFetch
  /** The node's row alone, which the read-back after an add is made through: never the person's load order, which can put a public gateway before the node. */
  readonly readBack: DataGatherer
  /** Which partition's pin the node runs next. */
  readonly pinTurns: PinTurns
  /** Why the node may not serve a website of this tunnel (its traffic would show the site), or undefined. */
  readonly routeRefusal: (route: TunnelRoute | undefined) => string | undefined
}

const noNodeToReadFrom: DataGatherer = { id: 'ipfs-node', supports: () => false, mount: async () => { throw new Error('there is no IPFS node to reach') } }

/** What keeping needs, from the host's configuration: the node only when the person reads IPFS from it, and a website of a tunnel only when the node would not show it. */
export function keepDepsOf (config: HostConfig, fetch: WebFetch, link: NodeLink, readBack: DataGatherer | undefined): KeepDeps {
  const { ipfsNode } = config
  return {
    node: ipfsNode,
    link,
    send: ipfsNode === undefined ? async () => { throw new Error('there is no IPFS node to reach') } : allowlisted([ipfsNode.endpoint], fetch, 'the IPFS node'),
    readBack: readBack ?? noNodeToReadFrom,
    pinTurns: new PinTurns(),
    routeRefusal: (route) => route === undefined || config.tunnelSitesReadNodes?.[route] === true ? undefined : IPFS_NOT_TUNNELLED
  }
}

export const fail = (failure: CodeFailure, reason: string): CodeReply<never> => ({ ok: false, failure, reason: clipMessage(reason) })
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

export interface Prepared {
  readonly endpoint: string
  /** What every request to the node carries: the key of the partition, and nothing when the caller asked for none. */
  readonly headers: Readonly<Record<string, string>>
  readonly signal: AbortSignal
  /** Sends a request to the node's endpoint that changes, or lists, what it holds. */
  readonly write: WebFetch
  /** Every word the node advertised in `x-orivon-node-features`: what a caller that answers more of a node that can say more asks of it. */
  readonly advertised: readonly string[]
  /** Reads from the node's endpoint with `headers` added to each request; a read that finds the node gone asks for it again once, as a mount does. */
  readonly read: Fetch
}

export interface PrepareOptions {
  /** The request is a question to the network and no site's: the node is sent no partition, so it keeps nothing under one. */
  readonly anonymous?: true
}

/** The time a request may take: what its caller was given, and never more than the host waits for the node. */
const deadlineOf = (asked: number | undefined): number => asked !== undefined && Number.isFinite(asked) && asked > 0 ? Math.min(asked, KEEP_DEADLINE_MS) : KEEP_DEADLINE_MS

/** The node, up and able to do every one of `features`, or the reply that says it is not. `deadlineMs` is the time the caller was given, when it said. Every request made through the result ends when that time passes or `cancelled` fires. */
export async function prepare (deps: KeepDeps, partition: string, route: TunnelRoute | undefined, features: Feature | readonly Feature[], cancelled: AbortSignal | undefined, deadlineMs?: number, options: PrepareOptions = {}): Promise<Prepared | CodeReply<never>> {
  if (!CODE_PARTITION.test(partition)) return fail('refused', 'a node keeps content only in the partition of the code that asks')
  const { node } = deps
  if (node === undefined) return fail('unavailable', NO_NODE_WORDS)
  const refusal = deps.routeRefusal(route)
  if (refusal !== undefined) return fail('unavailable', refusal)
  const timeout = AbortSignal.timeout(deadlineOf(deadlineMs))
  const signal = cancelled === undefined ? timeout : AbortSignal.any([cancelled, timeout])
  let advertised: readonly string[]
  try {
    await deps.link.ensure(signal)
    const health = await deps.link.reading(async (url, init) => await deps.send(url, init))(`${node.endpoint}/health`, { headers: {}, signal })
    await health.body?.cancel()
    // A node that is not well says so apart from one that is well and lacks a feature: the shell reads the second as a node that announces nothing, never the first.
    if (!health.ok) return fail('unavailable', `${NODE_DOWN_WORDS}: it answered ${String(health.status)} to its health check`)
    advertised = (health.headers.get(NODE_FEATURES_HEADER) ?? '').split(',').map((name) => name.trim())
    const missing = [features].flat().find((feature) => !advertised.includes(feature))
    if (missing !== undefined) return fail('unavailable', lacksWords(missing))
  } catch (error) {
    const failed = codeFailure(error)
    // A node that would not start or answer is down, in words a page may be told; what it said stays after them. A call that was stopped or ran out of time says nothing of the node.
    return failed.failure === 'unavailable' && !signal.aborted ? fail('unavailable', `${NODE_DOWN_WORDS}: ${failed.reason}`) : failed
  }
  const headers = options.anonymous === true ? {} : { [PARTITION_HEADER]: partitionStoreKey(node.partitionSalt, partition) }
  const read = deps.link.reading(async (url, init) => await deps.send(url, { ...init, headers: { ...init.headers, ...headers } }))
  return { endpoint: node.endpoint, headers, signal, write: deps.link.writing(deps.send), advertised, read }
}

export const isFailure = (value: Prepared | CodeReply<never>): value is CodeReply<never> => 'ok' in value

/** The pages in which the node says the space kept for every site together is used up, not one site's own cap: a pin over the budget, and an add whose file and pins would pass it. */
const SHARED_BUDGET_PAGE = /across all partitions|bytes of the store, over the budget/
/** Longer than any page the node sends for a status. */
const MAX_STATUS_PAGE_BYTES = 8 * 1024

/** What a node's status says about a request that did not succeed. A 507 is a limit of the one site unless its page says the shared budget is what ran out, which is nothing the site did alone. */
export async function statusFailure (response: Response, what: string): Promise<CodeReply<never>> {
  const { status } = response
  if (status === 507) {
    const page = await readCapped(response, MAX_STATUS_PAGE_BYTES).then((bytes) => new TextDecoder().decode(bytes), () => '')
    if (SHARED_BUDGET_PAGE.test(page)) return fail('unavailable', SPACE_FULL_WORDS)
    return fail('limit', `the node would not keep that: ${what} is over what it keeps for one site`)
  }
  await response.body?.cancel()
  if (status === 413) return fail('limit', `the node would not keep that: ${what} is over what it keeps for one site`)
  if (status === 404) return fail('not-found', `the node has no such ${what}`)
  return fail('unavailable', `the node answered ${String(status)} to ${what}`)
}

/** The node's answers to a pin that say what a site can act on, apart from the network lacking the content: its own fault (500), a pin already running (429), a block it cannot check or read (400). */
const PIN_STATUS_WORDS: ReadonlyMap<number, string> = new Map([[500, NODE_FAULT_WORDS], [429, NODE_BUSY_WORDS], [400, CANNOT_KEEP_WORDS]])

/**
 * What a node's status says about a pin that did not succeed: no block that landed in its stall window, or no provider at all (404), or a pin that ended for want of blocks or ran out of time (504), is content it could
 * not fetch, which a site can say. A 500 is the node's own store or an address it was given, a fault of this computer and not missing content, so it is told as that, and a 429 and a 400 each in words of their own.
 */
async function pinFailure (response: Response): Promise<CodeReply<never>> {
  const words = PIN_STATUS_WORDS.get(response.status)
  if (words !== undefined) {
    await response.body?.cancel()
    return fail('unavailable', words)
  }
  const failed = await statusFailure(response, 'the content')
  if (failed.failure === 'not-found') return fail('not-found', NOT_ON_NETWORK_WORDS)
  return response.status === 504 ? fail('unavailable', NOT_ON_NETWORK_WORDS) : failed
}

export async function jsonOf (response: Response): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await readCapped(response, MAX_ANSWER_BYTES))) as unknown
}

export const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function pinOf (value: unknown): IpfsPin | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { cid, blocks, bytes } = value as Record<string, unknown>
  const canonical = typeof cid === 'string' ? canonicalCid(cid) : undefined
  if (canonical === undefined || (blocks !== undefined && !isCount(blocks)) || (bytes !== undefined && !isCount(bytes))) return undefined
  return { cid: canonical, ...(blocks !== undefined && { blocks }), ...(bytes !== undefined && { bytes }) }
}

export async function ipfsAdd (request: Extract<HostRequest, { kind: 'ipfs-add' }>, deps: KeepDeps, cancelled?: AbortSignal): Promise<CodeReply<{ cid: string }>> {
  const { bytes, partition, route } = request
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_ADD_BYTES) return fail('refused', `what is added is between 1 byte and ${String(MAX_ADD_BYTES)} bytes`)
  const ready = await prepare(deps, partition, route, 'add', cancelled)
  if (isFailure(ready)) return ready
  try {
    const response = await ready.write(`${ready.endpoint}/orivon/add`, { method: 'POST', headers: { ...ready.headers, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes), signal: ready.signal })
    if (!response.ok) return await statusFailure(response, 'the content')
    const cid = canonicalCid(String((await jsonOf(response) as { cid?: unknown } | null)?.cid))
    if (cid === undefined) return fail('unverifiable', 'the node answered an add with something that is not a CID')
    // The node is trusted to store, not to name: read the bytes back from the node alone, through the path that checks every block, and compare.
    const pointer = { kind: 'ipfs', cid } as const
    const mounted = await deps.readBack.mount(cid, [{ type: 'contenthash', pointer, provenance: { via: 'address' } }], ready.signal, partition)
    const back = await readSiteFile(mounted, undefined, MAX_ADD_BYTES, ready.signal)
    if (!back.ok) return back
    if (sha256(back.bytes) !== sha256(bytes)) return fail('unverifiable', 'the CID the node returned names other bytes than were added')
    return { ok: true, cid }
  } catch (error) {
    return codeFailure(error)
  }
}

function importedOf (value: unknown): IpfsImport | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { cid, blocks, bytes } = value as Record<string, unknown>
  const canonical = typeof cid === 'string' ? canonicalCid(cid) : undefined
  return canonical === undefined || !isCount(blocks) || !isCount(bytes) ? undefined : { cid: canonical, blocks, bytes }
}

/** The CAR of a folder (at most `MAX_IMPORT_BYTES`) kept, pinned, in the caller's partition. The node checks every block and that the blocks are the DAG under one root; the host checks that the root it answers is the CAR's own, and that the node serves it. */
export async function ipfsImport (request: Extract<HostRequest, { kind: 'ipfs-import' }>, deps: KeepDeps, cancelled?: AbortSignal): Promise<CodeReply<{ imported: IpfsImport }>> {
  const { bytes, partition, route } = request
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_IMPORT_BYTES) return fail('refused', `what is imported is between 1 byte and ${String(MAX_IMPORT_BYTES)} bytes`)
  const named = carRoot(bytes)
  if (!named.ok) return fail('refused', named.reason)
  const ready = await prepare(deps, partition, route, 'car', cancelled)
  if (isFailure(ready)) return ready
  try {
    const send = async (): Promise<Response> => await ready.write(`${ready.endpoint}/orivon/import`, { method: 'POST', headers: { ...ready.headers, 'content-type': 'application/vnd.ipld.car' }, body: new Uint8Array(bytes), signal: ready.signal })
    const response = await deps.pinTurns.run(partition, send, ready.signal)
    if (response === undefined) return fail('limit', 'this site already has a pin or an import running or waiting: the node keeps one thing at a time, and a site has one turn')
    // A 400 is the node saying the CAR is not a complete folder under its root: the page's to fix.
    if (response.status === 400) {
      await response.body?.cancel()
      return fail('refused', 'the node would not take that CAR')
    }
    if (!response.ok) return await statusFailure(response, 'the import')
    const imported = importedOf(await jsonOf(response))
    if (imported === undefined) return fail('unavailable', 'the node answered an import with something unexpected')
    if (imported.cid !== named.cid) return fail('unverifiable', 'the node kept other content than the CAR names')
    // The node is trusted to store, not to name: its root block is read back from the node alone, through the path that checks every block.
    const mounted = await deps.readBack.mount(imported.cid, [{ type: 'contenthash', pointer: { kind: 'ipfs', cid: imported.cid }, provenance: { via: 'address' } }], ready.signal, partition)
    const root = await mounted.open('/', undefined, ready.signal)
    await root.body[Symbol.asyncIterator]().return?.()
    return { ok: true, imported }
  } catch (error) {
    if (ready.signal.aborted) return fail('unavailable', 'the import was stopped, or did not finish in the time this call was given')
    return codeFailure(error)
  }
}

export async function ipfsPin (request: Extract<HostRequest, { kind: 'ipfs-pin' }>, deps: KeepDeps, cancelled?: AbortSignal): Promise<CodeReply<{ pin: IpfsPin }>> {
  const cid = canonicalCid(request.cid)
  if (cid === undefined) return fail('refused', 'the CID is not a base32 CIDv1')
  const ready = await prepare(deps, request.partition, request.route, 'pin', cancelled, request.deadlineMs)
  if (isFailure(ready)) return ready
  try {
    const send = async (): Promise<Response> => await ready.write(`${ready.endpoint}/orivon/pin/${cid}`, { method: request.unpin === true ? 'DELETE' : 'POST', headers: ready.headers, signal: ready.signal })
    // Only a pin takes the node's one pin slot; letting go of one does not wait for it.
    const response = request.unpin === true ? await send() : await deps.pinTurns.run(request.partition, send, ready.signal)
    if (response === undefined) return fail('limit', 'this site already has a pin running or waiting: the node pins one thing at a time, and a site has one turn')
    if (!response.ok) return request.unpin === true ? await statusFailure(response, 'the content') : await pinFailure(response)
    if (request.unpin === true) { await response.body?.cancel(); return { ok: true, pin: { cid } } }
    const pin = pinOf(await jsonOf(response))
    if (pin === undefined || pin.cid !== cid) return fail('unavailable', 'the node answered a pin with something unexpected')
    return { ok: true, pin }
  } catch (error) {
    if (ready.signal.aborted) return fail('unavailable', 'the pin was stopped, or did not finish in the time this call was given')
    return codeFailure(error)
  }
}

export async function ipfsPins (request: Extract<HostRequest, { kind: 'ipfs-pins' }>, deps: KeepDeps, cancelled?: AbortSignal): Promise<CodeReply<{ pins: readonly IpfsPin[] }>> {
  const ready = await prepare(deps, request.partition, request.route, 'pin', cancelled)
  if (isFailure(ready)) return ready
  try {
    const response = await ready.write(`${ready.endpoint}/orivon/pins`, { method: 'GET', headers: ready.headers, signal: ready.signal })
    if (!response.ok) return await statusFailure(response, 'the list')
    const body = await jsonOf(response)
    const list = Array.isArray(body) ? body as unknown[] : (body as { pins?: unknown } | null)?.pins
    if (!Array.isArray(list)) return fail('unavailable', 'the node answered the list of pins with something unexpected')
    const pins = list.slice(0, MAX_PINS).map(pinOf)
    if (pins.some((pin) => pin === undefined)) return fail('unavailable', 'the node answered the list of pins with something unexpected')
    return { ok: true, pins: pins as IpfsPin[] }
  } catch (error) {
    return codeFailure(error)
  }
}
