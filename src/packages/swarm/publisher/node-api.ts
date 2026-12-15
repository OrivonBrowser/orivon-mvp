// The requests the browser makes of its own Swarm node to publish: the batches, a folder as a collection, a feed's manifest and one update of a
// feed as a single-owner chunk, and the two reads that tell where a feed ends. Only main reaches the node (the port gate closes it to pages), and
// every answer is believed only in the form it is checked in: a reference of 64 lowercase hexadecimal characters, an update's own address.

import { bytesToHex } from 'viem'
import { feedUpdateAddress } from '../../../protocols/swarm/chunk.js'
import type { SignedUpdate } from '../../../protocols/swarm/feed-update.js'
import { parseStamps } from '../node-protocol/storage-plan.js'
import type { Stamp } from '../node-protocol/storage-plan.js'
import { CHUNK_TIMEOUT_SECONDS } from '../node-protocol/upload-clock.js'
import { ERROR_DOCUMENT, INDEX_DOCUMENT } from '../node-protocol/site-tar.js'
import { verifyCollection, verifyFeedManifest } from './own-node/read-back.js'
import type { ReadBack, SentFile } from './own-node/read-back.js'

export type NodeFetch = (url: string, init?: RequestInit) => Promise<Response>

export interface NodeApiDeps {
  readonly endpoint: () => string
  readonly fetch: NodeFetch
  /** The fetch an upload goes through: the node answers it only once every chunk is taken, which can be long after the last byte was sent. Defaults to `fetch`. */
  readonly uploadFetch?: NodeFetch
  /**
   * Asks for proof of what the node answers: after an upload the files are read back from it and checked against the reference, and a feed's manifest
   * against the owner and topic asked for. For a node the person named; the browser's own is not asked to prove its answers. The counts how each ended.
   */
  readonly readBack?: { readonly counted: (outcome: ReadBack) => void }
}

/**
 * Why a post to the node did not end well: it refused the batch, a manifest too wide for it, no peer took a chunk in time, the node could not be
 * reached, the time ceiling stopped it, it wants a token it was not given, what it holds under its answer is not what was sent, or the token of the
 * node could not be read just now, so no request was made.
 */
export type PostFailure = 'refused' | 'too-big' | 'no-peer' | 'unreachable' | 'ceiling' | 'unauthorized' | 'unverified' | 'token-unread'
export type Posted = { readonly ok: true } | { readonly ok: false, readonly because: PostFailure }
export type PostedReference = { readonly ok: true, readonly reference: string } | { readonly ok: false, readonly because: PostFailure }

export interface UploadRequest {
  readonly tar: Uint8Array
  readonly batchId: string
  /** Whether the folder holds `index.html` at its top. */
  readonly index: boolean
  /** Whether the folder holds `404.html` at its top. */
  readonly error: boolean
  /** The files the archive was made of, for a node whose answer is read back. */
  readonly files?: readonly SentFile[]
  readonly signal: AbortSignal
}

export interface NodeApi {
  /** The batches, or why they are not known: `unauthorized` when the node asks for a token, `token-unread` when the token could not be read and the node was not asked. */
  stamps: (signal: AbortSignal) => Promise<{ readonly ok: true, readonly stamps: Stamp[] } | { readonly ok: false, readonly because?: 'unauthorized' | 'token-unread' }>
  upload: (request: UploadRequest) => Promise<PostedReference>
  postUpdate: (update: SignedUpdate, batchId: string, signal: AbortSignal) => Promise<Posted>
  feedManifest: (owner: string, topic: string, batchId: string, signal: AbortSignal) => Promise<PostedReference>
  /** Whether the network holds update `index`; rejects when the node cannot say, which is no answer. */
  updateExists: (owner: string, topic: string, index: bigint, signal: AbortSignal) => Promise<boolean>
  /** The node's own idea of the next index of a feed, or undefined: never more than a hint. */
  feedHint: (owner: string, topic: string, signal: AbortSignal) => Promise<bigint | undefined>
}

/** The name of the error a request of the node's own fetch ends with when the token could not be read (`integration/own-node.ts`): the request was not made, so the node did not fail to answer. */
export const TOKEN_UNREAD = 'TokenUnread'
export const isTokenUnread = (error: unknown): boolean => (error as { name?: unknown } | null)?.name === TOKEN_UNREAD

const STAMPS_MS = 10_000
const READ_MS = 20_000
const REFERENCE = /^[0-9a-f]{64}$/
const HINT = /^[0-9a-f]{1,16}$/
const hexOf = (bytes: Uint8Array): string => bytesToHex(bytes).slice(2)
/** The local fetch sends a view's bytes as they are; the DOM typing of a body does not name a view over a shared buffer. */
const bytesBody = (bytes: Uint8Array): BodyInit => bytes as unknown as BodyInit

function failureOf (status: number): PostFailure {
  if (status === 401 || status === 403) return 'unauthorized'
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
    } catch (error) {
      return { ok: false, because: isTokenUnread(error) ? 'token-unread' : endedBy(signal) }
    }
    if (response.status !== 201) {
      await response.body?.cancel().catch(() => {})
      return { ok: false, because: failureOf(response.status) }
    }
    const reference = await referenceOf(response)
    if (reference === undefined || (expected !== undefined && reference !== expected)) return { ok: false, because: 'unreachable' }
    return { ok: true, reference }
  }

  /** `posted` when `check` proves what the node answered, else the failure: a node that holds something else, or none of it, is not believed. */
  async function proven (posted: PostedReference & { ok: true }, check: () => Promise<ReadBack>): Promise<PostedReference> {
    const outcome = await check()
    deps.readBack?.counted(outcome)
    return outcome === 'verified' || outcome === 'unchecked' ? posted : { ok: false, because: outcome === 'mismatch' ? 'unverified' : 'unreachable' }
  }

  return {
    async stamps (signal) {
      try {
        const response = await deps.fetch(url('/stamps'), { signal: AbortSignal.any([signal, AbortSignal.timeout(STAMPS_MS)]) })
        if (response.status === 401 || response.status === 403) {
          await response.body?.cancel().catch(() => {})
          return { ok: false, because: 'unauthorized' }
        }
        return response.ok ? { ok: true, stamps: parseStamps(await response.json()) } : { ok: false }
      } catch (error) {
        return isTokenUnread(error) ? { ok: false, because: 'token-unread' } : { ok: false }
      }
    },

    async upload ({ tar, batchId, index, error, files, signal }) {
      const headers = stamped(batchId, {
        'content-type': 'application/x-tar',
        'swarm-collection': 'true',
        ...(index ? { 'swarm-index-document': INDEX_DOCUMENT } : {}),
        ...(error ? { 'swarm-error-document': ERROR_DOCUMENT } : {})
      })
      const posted = await post('/bzz', { headers, body: bytesBody(tar) }, signal, undefined, deps.uploadFetch ?? deps.fetch)
      if (!posted.ok || deps.readBack === undefined || files === undefined) return posted
      return await proven(posted, async () => await verifyCollection(deps.fetch, deps.endpoint(), posted.reference, files, signal))
    },

    async postUpdate (update, batchId, signal) {
      const path = `/soc/${update.owner}/${hexOf(update.id)}?sig=${hexOf(update.signature)}`
      const posted = await post(path, { headers: stamped(batchId), body: bytesBody(update.wrapped) }, signal, update.address)
      return posted.ok ? { ok: true } : posted
    },

    async feedManifest (owner, topic, batchId, signal) {
      const posted = await post(`/feeds/${owner}/${topic}?type=sequence`, { headers: stamped(batchId) }, signal)
      if (!posted.ok || deps.readBack === undefined) return posted
      return await proven(posted, async () => await verifyFeedManifest(deps.fetch, deps.endpoint(), posted.reference, { owner, topic }, signal))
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
