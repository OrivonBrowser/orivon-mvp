// What the browser asks Orivon's own IPFS node to list (`pins`): the CIDs it holds in the partition of the asking principal and nowhere else.
// The host trusts the node for storing and for nothing else, and a node that does not advertise `pin` in `x-orivon-node-features` answers
// `unavailable`. A page's code keeps in the node through the node's own page, never through the host.

import { readCapped } from '../gateways/gateways.js'
import { PARTITION_HEADER } from '../ipfs-node/protocol.js'
import { CODE_PARTITION, canonicalCid, codeFailure } from './code-reads.js'
import type { NodeLink } from './node-link.js'
import { partitionStoreKey } from './partition-key.js'
import { MAX_PINS, clipMessage } from './protocol.js'
import type { CodeFailure, CodeReply, HostConfig, HostRequest, IpfsPin, TunnelRoute } from './protocol.js'
import { allowlisted } from './egress.js'
import { NODE_DOWN_WORDS, NODE_FEATURES_HEADER, NO_NODE_WORDS, SPACE_FULL_WORDS, lacksWords } from './keep-words.js'
import type { NodeFeature } from './keep-words.js'
import type { WebFetch } from './egress.js'
import { IPFS_NOT_TUNNELLED } from './tunnel-protocols.js'

/** The most a node's answer to a keep request is read to. */
const MAX_ANSWER_BYTES = 1024 * 1024
const KEEP_DEADLINE_MS = 120_000

/** What the node's `GET /health` names in `x-orivon-node-features` beyond reading: `add,pin,car`, and `provide,ipns,sealed-keys` after them when it was started to publish. */
export type Feature = NodeFeature

export interface KeepDeps {
  /** Absent when the person reads IPFS from public gateways: there is no node to keep anything. */
  readonly node: HostConfig['ipfsNode']
  readonly link: NodeLink
  /** Reaches the node's endpoint and nothing else. */
  readonly send: WebFetch
  /** Why the node may not serve a website of this tunnel (its traffic would show the site), or undefined. */
  readonly routeRefusal: (route: TunnelRoute | undefined) => string | undefined
}

/** What keeping needs, from the host's configuration: the node only when the person reads IPFS from it, and a website of a tunnel only when the node would not show it. */
export function keepDepsOf (config: HostConfig, fetch: WebFetch, link: NodeLink): KeepDeps {
  const { ipfsNode } = config
  return {
    node: ipfsNode,
    link,
    send: ipfsNode === undefined ? async () => { throw new Error('there is no IPFS node to reach') } : allowlisted([ipfsNode.endpoint], fetch, 'the IPFS node'),
    routeRefusal: (route) => route === undefined || config.tunnelSitesReadNodes?.[route] === true ? undefined : IPFS_NOT_TUNNELLED
  }
}

export const fail = (failure: CodeFailure, reason: string): CodeReply<never> => ({ ok: false, failure, reason: clipMessage(reason) })

export interface Prepared {
  readonly endpoint: string
  readonly headers: Readonly<Record<string, string>>
  readonly signal: AbortSignal
  /** Sends a request to the node's endpoint that changes, or lists, what it holds. */
  readonly write: WebFetch
  /** Every word the node advertised in `x-orivon-node-features`: what a caller that answers more of a node that can say more asks of it. */
  readonly advertised: readonly string[]
}

/** The node, up and able to do every one of `features`, or the reply that says it is not. Every request made through the result ends when the host's bound for the node passes or `cancelled` fires. */
export async function prepare (deps: KeepDeps, partition: string, route: TunnelRoute | undefined, features: Feature | readonly Feature[], cancelled: AbortSignal | undefined): Promise<Prepared | CodeReply<never>> {
  if (!CODE_PARTITION.test(partition)) return fail('refused', 'a node keeps content only in the partition of the code that asks')
  const { node } = deps
  if (node === undefined) return fail('unavailable', NO_NODE_WORDS)
  const refusal = deps.routeRefusal(route)
  if (refusal !== undefined) return fail('unavailable', refusal)
  const timeout = AbortSignal.timeout(KEEP_DEADLINE_MS)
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
  return { endpoint: node.endpoint, headers: { [PARTITION_HEADER]: partitionStoreKey(node.partitionSalt, partition) }, signal, write: deps.link.writing(deps.send), advertised }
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
