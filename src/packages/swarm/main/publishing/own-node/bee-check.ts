// Whether what answers at the address is a Swarm node, asked before the address is kept. A Bee node answers `/health` with a status, its version
// and the version of its API, and `/stamps` with the list of its batches (which also shows whether the token, if one is needed, is right). Only the
// shape of those answers is believed, and only a version made of digits is ever shown.

import { withinTime } from '../../../publisher/own-node/bounded.js'
import { NodeRefused } from './node-fetch.js'
import type { NodeFetch } from './node-fetch.js'
import type { CheckOutcome } from '../../../publisher/own-node/words.js'

export type BeeCheck =
  | { readonly ok: true, readonly apiVersion: string }
  | { readonly ok: false, readonly outcome: Exclude<CheckOutcome, 'ok' | 'address'> }

const CHECK_MS = 10_000
const API_VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/
const NODE_VERSION = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/

async function jsonOf (response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What an answer that is not a success says: a node that wants a token says so with 401 or 403, anything else is not what a Bee node answers. */
function failedWith (status: number): BeeCheck {
  return { ok: false, outcome: status === 401 || status === 403 ? 'token' : 'not-a-node' }
}

/** A refused request is `inside` when the name led there or connected there, `unjudged` when where it connected could not be told, and no answer at all when it was for another address than the node's. */
function refusedOutcome (refusal: NodeRefused): Extract<BeeCheck, { ok: false }>['outcome'] {
  if (refusal.kind === 'elsewhere') return 'unreachable'
  return refusal.kind === 'unobserved' ? 'unjudged' : 'inside'
}

export async function checkBeeNode (fetch: NodeFetch, endpoint: string, signal?: AbortSignal): Promise<BeeCheck> {
  const within = withinTime(signal, CHECK_MS)
  try {
    const health = await fetch(`${endpoint}/health`, { signal: within })
    if (health.status !== 200) {
      await health.body?.cancel().catch(() => {})
      return failedWith(health.status)
    }
    const body = await jsonOf(health)
    if (!isObject(body) || body['status'] !== 'ok' || typeof body['version'] !== 'string' || !NODE_VERSION.test(body['version'])) return { ok: false, outcome: 'not-a-node' }
    const apiVersion = body['apiVersion']
    if (typeof apiVersion !== 'string' || !API_VERSION.test(apiVersion)) return { ok: false, outcome: 'not-a-node' }
    const stamps = await fetch(`${endpoint}/stamps`, { signal: within })
    if (stamps.status !== 200) {
      await stamps.body?.cancel().catch(() => {})
      return failedWith(stamps.status)
    }
    const listed = await jsonOf(stamps)
    return isObject(listed) && Array.isArray(listed['stamps']) ? { ok: true, apiVersion } : { ok: false, outcome: 'not-a-node' }
  } catch (error) {
    return { ok: false, outcome: error instanceof NodeRefused ? refusedOutcome(error) : 'unreachable' }
  }
}
