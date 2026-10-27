// What a page's code asks Orivon's own IPFS node to keep (`IPFS_0_1.add`, `pin`, `unpin`, `pins`): bytes added to the node, a CID
// fetched and held, in the partition of the asking principal and nowhere else. The node announces nothing. The host trusts it for
// storing and for nothing else: an added CID is read back through the verifying gatherer and its bytes compared with what was sent
// before the CID is handed to anyone, and a node that does not advertise `add` or `pin` in `x-orivon-node-features` answers `unavailable`.

import { createHash } from 'node:crypto'
import { readCapped } from '../gateways/gateways.js'
import { PARTITION_HEADER } from '../ipfs-node/protocol.js'
import { CODE_PARTITION, canonicalCid, codeFailure, readCodeFile } from './code-reads.js'
import type { NodeLink } from './node-link.js'
import { partitionStoreKey } from './partition-key.js'
import { MAX_ADD_BYTES, MAX_PINS, clipMessage } from './protocol.js'
import type { CodeFailure, CodeReply, HostConfig, HostRequest, IpfsPin, TunnelRoute } from './protocol.js'
import type { SiteSource } from './serve/sites.js'
import { allowlisted } from './egress.js'
import type { WebFetch } from './egress.js'
import { IPFS_NOT_TUNNELLED } from './tunnel-protocols.js'

/** The node's answer to `GET /health` names what it can do beyond reading, in this header: `add,pin`. */
export const FEATURES_HEADER = 'x-orivon-node-features'
/** The most a node's answer to a keep request is read to. */
const MAX_ANSWER_BYTES = 1024 * 1024
const KEEP_DEADLINE_MS = 120_000

type Feature = 'add' | 'pin'

export interface KeepDeps {
  /** Absent when the person reads IPFS from public gateways: there is no node to keep anything. */
  readonly node: HostConfig['ipfsNode']
  readonly link: NodeLink
  /** Reaches the node's endpoint and nothing else. */
  readonly send: WebFetch
  /** Where the read-back after an add is made. */
  readonly sites: SiteSource
  /** Why the node may not serve a website of this tunnel (its traffic would show the site), or undefined. */
  readonly routeRefusal: (route: TunnelRoute | undefined) => string | undefined
}

/** What keeping needs, from the host's configuration: the node only when the person reads IPFS from it, and a website of a tunnel only when the node would not show it. */
export function keepDepsOf (config: HostConfig, fetch: WebFetch, link: NodeLink, sites: SiteSource): KeepDeps {
  const { ipfsNode } = config
  return {
    node: ipfsNode,
    link,
    send: ipfsNode === undefined ? async () => { throw new Error('there is no IPFS node to reach') } : allowlisted([ipfsNode.endpoint], fetch, 'the IPFS node'),
    sites,
    routeRefusal: (route) => route === undefined || config.tunnelSitesReadNodes?.[route] === true ? undefined : IPFS_NOT_TUNNELLED
  }
}

const fail = (failure: CodeFailure, reason: string): CodeReply<never> => ({ ok: false, failure, reason: clipMessage(reason) })
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

interface Prepared {
  readonly endpoint: string
  readonly headers: Readonly<Record<string, string>>
  readonly signal: AbortSignal
  /** Sends a request to the node's endpoint that changes, or lists, what it holds. */
  readonly write: WebFetch
}

/** The node, up and able to do `feature`, or the reply that says it is not. Every request made through the result ends when `cancelled` fires. */
async function prepare (deps: KeepDeps, partition: string, route: TunnelRoute | undefined, feature: Feature, cancelled: AbortSignal | undefined): Promise<Prepared | CodeReply<never>> {
  if (!CODE_PARTITION.test(partition)) return fail('refused', 'a node keeps content only in the partition of the code that asks')
  const { node } = deps
  if (node === undefined) return fail('unavailable', 'IPFS is read from public gateways, which keep nothing: adding and keeping content need the IPFS node Orivon runs on this computer')
  const refusal = deps.routeRefusal(route)
  if (refusal !== undefined) return fail('unavailable', refusal)
  const signal = cancelled === undefined ? AbortSignal.timeout(KEEP_DEADLINE_MS) : AbortSignal.any([cancelled, AbortSignal.timeout(KEEP_DEADLINE_MS)])
  try {
    await deps.link.ensure(signal)
    const health = await deps.link.reading(async (url, init) => await deps.send(url, init))(`${node.endpoint}/health`, { headers: {}, signal })
    await health.body?.cancel()
    const features = (health.headers.get(FEATURES_HEADER) ?? '').split(',').map((name) => name.trim())
    if (!health.ok || !features.includes(feature)) return fail('unavailable', `this IPFS node cannot ${feature === 'add' ? 'add' : 'keep'} content: it does not advertise that in ${FEATURES_HEADER}`)
  } catch (error) {
    return codeFailure(error)
  }
  return { endpoint: node.endpoint, headers: { [PARTITION_HEADER]: partitionStoreKey(node.partitionSalt, partition) }, signal, write: deps.link.writing(deps.send) }
}

const isFailure = (value: Prepared | CodeReply<never>): value is CodeReply<never> => 'ok' in value

/** What a node's status says about a request that did not succeed. */
function statusFailure (status: number, what: string): CodeReply<never> {
  if (status === 413 || status === 507) return fail('limit', `the node would not keep that: ${what} is over what it keeps for one site`)
  if (status === 404) return fail('not-found', `the node has no such ${what}`)
  return fail('unavailable', `the node answered ${String(status)} to ${what}`)
}

async function jsonOf (response: Response): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await readCapped(response, MAX_ANSWER_BYTES))) as unknown
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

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
    if (!response.ok) { await response.body?.cancel(); return statusFailure(response.status, 'the content') }
    const cid = canonicalCid(String((await jsonOf(response) as { cid?: unknown } | null)?.cid))
    if (cid === undefined) return fail('unverifiable', 'the node answered an add with something that is not a CID')
    // The node is trusted to store, not to name: read the bytes back through the path that checks every block, and compare.
    const back = await readCodeFile(deps.sites, `${cid}.ipfs.orivon`, partition, route, undefined, MAX_ADD_BYTES, ready.signal)
    if (!back.ok) return back
    if (sha256(back.bytes) !== sha256(bytes)) return fail('unverifiable', 'the CID the node returned names other bytes than were added')
    return { ok: true, cid }
  } catch (error) {
    return codeFailure(error)
  }
}

export async function ipfsPin (request: Extract<HostRequest, { kind: 'ipfs-pin' }>, deps: KeepDeps, cancelled?: AbortSignal): Promise<CodeReply<{ pin: IpfsPin }>> {
  const cid = canonicalCid(request.cid)
  if (cid === undefined) return fail('refused', 'the CID is not a base32 CIDv1')
  const ready = await prepare(deps, request.partition, request.route, 'pin', cancelled)
  if (isFailure(ready)) return ready
  try {
    const response = await ready.write(`${ready.endpoint}/orivon/pin/${cid}`, { method: request.unpin === true ? 'DELETE' : 'POST', headers: ready.headers, signal: ready.signal })
    if (!response.ok) { await response.body?.cancel(); return statusFailure(response.status, 'the content') }
    if (request.unpin === true) { await response.body?.cancel(); return { ok: true, pin: { cid } } }
    const pin = pinOf(await jsonOf(response))
    if (pin === undefined || pin.cid !== cid) return fail('unavailable', 'the node answered a pin with something unexpected')
    return { ok: true, pin }
  } catch (error) {
    return codeFailure(error)
  }
}

export async function ipfsPins (request: Extract<HostRequest, { kind: 'ipfs-pins' }>, deps: KeepDeps, cancelled?: AbortSignal): Promise<CodeReply<{ pins: readonly IpfsPin[] }>> {
  const ready = await prepare(deps, request.partition, request.route, 'pin', cancelled)
  if (isFailure(ready)) return ready
  try {
    const response = await ready.write(`${ready.endpoint}/orivon/pins`, { method: 'GET', headers: ready.headers, signal: ready.signal })
    if (!response.ok) { await response.body?.cancel(); return statusFailure(response.status, 'the list') }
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
