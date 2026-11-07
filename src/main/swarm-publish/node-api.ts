// The requests the browser makes of its own Swarm node to publish: the batches, a folder as a collection, a feed's manifest and one update of a
// feed as a single-owner chunk, and the two reads that tell where a feed ends. Only main reaches the node (the port gate closes it to pages), and
// every answer is believed only in the form it is checked in: a reference of 64 lowercase hexadecimal characters, an update's own address.

import { bytesToHex } from 'viem'
import { feedUpdateAddress } from '../../protocols/swarm/chunk.js'
import type { SignedUpdate } from '../../protocols/swarm/feed-update.js'
import { parseStamps } from '../../protocols/swarm-node/storage-plan.js'
import type { Stamp } from '../../protocols/swarm-node/storage-plan.js'
import { CHUNK_TIMEOUT_SECONDS } from '../../protocols/swarm-node/upload-clock.js'
import { ERROR_DOCUMENT, INDEX_DOCUMENT } from '../../protocols/swarm-node/site-tar.js'

export type NodeFetch = (url: string, init?: RequestInit) => Promise<Response>

export interface NodeApiDeps {
  readonly endpoint: () => string
  readonly fetch: NodeFetch
  /** The fetch an upload goes through: the node answers it only once every chunk is taken, which can be long after the last byte was sent. Defaults to `fetch`. */
  readonly uploadFetch?: NodeFetch
}

/** Why a post to the node did not end well: it refused the batch, a manifest too wide for it, no peer took a chunk in time, the node could not be reached, or the time ceiling stopped it. */
export type PostFailure = 'refused' | 'too-big' | 'no-peer' | 'unreachable' | 'ceiling'
export type Posted = { readonly ok: true } | { readonly ok: false, readonly because: PostFailure }
export type PostedReference = { readonly ok: true, readonly reference: string } | { readonly ok: false, readonly because: PostFailure }

export interface UploadRequest {
  readonly tar: Uint8Array
  readonly batchId: string
  /** Whether the folder holds `index.html` at its top. */
  readonly index: boolean
  /** Whether the folder holds `404.html` at its top. */
  readonly error: boolean
  readonly signal: AbortSignal
}

export interface NodeApi {
  stamps: (signal: AbortSignal) => Promise<{ readonly ok: true, readonly stamps: Stamp[] } | { readonly ok: false }>
  upload: (request: UploadRequest) => Promise<PostedReference>
  postUpdate: (update: SignedUpdate, batchId: string, signal: AbortSignal) => Promise<Posted>
  feedManifest: (owner: string, topic: string, batchId: string, signal: AbortSignal) => Promise<PostedReference>
  /** Whether the network holds update `index`; rejects when the node cannot say, which is no answer. */
  updateExists: (owner: string, topic: string, index: bigint, signal: AbortSignal) => Promise<boolean>
  /** The node's own idea of the next index of a feed, or undefined: never more than a hint. */
  feedHint: (owner: string, topic: string, signal: AbortSignal) => Promise<bigint | undefined>
}

const STAMPS_MS = 10_000
const READ_MS = 20_000
const REFERENCE = /^[0-9a-f]{64}$/
const HINT = /^[0-9a-f]{1,16}$/
const hexOf = (bytes: Uint8Array): string => bytesToHex(bytes).slice(2)
/** The local fetch sends a view's bytes as they are; the DOM typing of a body does not name a view over a shared buffer. */
const bytesBody = (bytes: Uint8Array): BodyInit => bytes as unknown as BodyInit

function failureOf (status: number): PostFailure {
  if (status === 402 || status === 400 || status === 422) return 'refused'
  if (status === 413) return 'too-big'
  if (status === 503) return 'unreachable'
  return 'no-peer'
}

function endedBy (signal: AbortSignal): PostFailure {
  return signal.aborted && (signal.reason as { name?: unknown } | undefined)?.name === 'TimeoutError' ? 'ceiling' : 'unreachable'
}

export function createNodeApi (deps: NodeApiDeps): NodeApi {
  const url = (path: string): string => `${deps.endpoint()}${path}`
  const stamped = (batchId: string, more: Record<string, string> = {}): Record<string, string> => ({ 'swarm-postage-batch-id': batchId, 'swarm-chunk-retrieval-timeout': `${String(CHUNK_TIMEOUT_SECONDS)}s`, ...more })

  async function referenceOf (response: Response): Promise<string | undefined> {
    try {
      const body: unknown = await response.json()
      const reference = typeof body === 'object' && body !== null ? (body as { reference?: unknown }).reference : undefined
      return typeof reference === 'string' && REFERENCE.test(reference) ? reference : undefined
    } catch {
      return undefined
    }
  }

  async function post (path: string, init: RequestInit, signal: AbortSignal, expected?: string, through: NodeFetch = deps.fetch): Promise<PostedReference> {
    let response: Response
    try {
      response = await through(url(path), { method: 'POST', ...init, signal })
    } catch {
      return { ok: false, because: endedBy(signal) }
    }
    if (response.status !== 201) {
      await response.body?.cancel().catch(() => {})
      return { ok: false, because: failureOf(response.status) }
    }
    const reference = await referenceOf(response)
    if (reference === undefined || (expected !== undefined && reference !== expected)) return { ok: false, because: 'unreachable' }
    return { ok: true, reference }
  }

  return {
    async stamps (signal) {
      try {
        const response = await deps.fetch(url('/stamps'), { signal: AbortSignal.any([signal, AbortSignal.timeout(STAMPS_MS)]) })
        return response.ok ? { ok: true, stamps: parseStamps(await response.json()) } : { ok: false }
      } catch {
        return { ok: false }
      }
    },

    async upload ({ tar, batchId, index, error, signal }) {
      const headers = stamped(batchId, {
        'content-type': 'application/x-tar',
        'swarm-collection': 'true',
        ...(index ? { 'swarm-index-document': INDEX_DOCUMENT } : {}),
        ...(error ? { 'swarm-error-document': ERROR_DOCUMENT } : {})
      })
      return await post('/bzz', { headers, body: bytesBody(tar) }, signal, undefined, deps.uploadFetch ?? deps.fetch)
    },

    async postUpdate (update, batchId, signal) {
      const path = `/soc/${update.owner}/${hexOf(update.id)}?sig=${hexOf(update.signature)}`
      const posted = await post(path, { headers: stamped(batchId), body: bytesBody(update.wrapped) }, signal, update.address)
      return posted.ok ? { ok: true } : posted
    },

    async feedManifest (owner, topic, batchId, signal) {
      return await post(`/feeds/${owner}/${topic}?type=sequence`, { headers: stamped(batchId) }, signal)
    },

    async updateExists (owner, topic, index, signal) {
      const response = await deps.fetch(url(`/chunks/${feedUpdateAddress(owner, topic, index)}`), { signal: AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]) })
      await response.body?.cancel().catch(() => {})
      if (response.status === 200) return true
      if (response.status === 404) return false
      throw new Error(`the node answered ${String(response.status)} when asked for an update of a feed`)
    },

    async feedHint (owner, topic, signal) {
      try {
        const response = await deps.fetch(url(`/feeds/${owner}/${topic}`), { signal: AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]) })
        await response.body?.cancel().catch(() => {})
        const next = response.status === 200 ? response.headers.get('swarm-feed-index-next') : null
        return next !== null && HINT.test(next) ? BigInt(`0x${next}`) : undefined
      } catch {
        return undefined
      }
    }
  }
}
