// What the execution servers answered that cannot change: a proof, a contract's code or an access list asked at a block named by its hash has
// the same answer from any server at any time, and Helios asks for the same ones again for every call it runs. The first request goes to the
// servers; the same request made while it is out, or later, is answered from it. The light client still proves every answer each time it is
// used, so a wrong one is refused as ever, and `forget` drops what was kept the moment it refuses one.

import { unlessAborted } from '../../../../protocols/resolution/timing.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'

/** The methods whose answer is fixed by the block hash they name, and where in `params` that block is. */
const BLOCK_PARAMETER: Readonly<Record<string, number>> = { eth_getProof: 2, eth_getCode: 1, eth_createAccessList: 1 }

const BLOCK_HASH = /^0x[0-9a-f]{64}$/i

/** How much is kept: answers (a contract's code is some 50 KB of text, a proof a few more), their text in all, and for how long. */
export const PINNED_LIMITS = Object.freeze({ entries: 400, bytes: 16 * 1024 * 1024, ttlMs: 90_000 })

export interface PinnedReads {
  /** `send`, answering a request it has seen already from what it kept. A request that names no block by its hash goes straight to `send`. */
  readonly wrap: (send: WebFetch) => WebFetch
  /** Drops everything kept, and a request still out stops being shared: those waiting on it still get its answer, and the next one asks again. */
  readonly forget: () => void
}

/** What a request asks, when it is one of those whose answer is fixed. */
interface Pinned {
  readonly key: string
  readonly id: unknown
}

type Stored =
  | { readonly ok: true, readonly result: unknown, readonly size: number }
  | { readonly ok: false, readonly status: number, readonly headers: [string, string][], readonly text: string, readonly size: 0 }

interface Entry {
  readonly pending: Promise<Stored>
  readonly at: number
  readonly shared: AbortController
  /** The requests waiting on it; the one request made for them all is cancelled when the last stops waiting. */
  waiting: number
  size: number
}

function pinnedOf (init: RequestInit | undefined): Pinned | undefined {
  const body = init?.body
  const text = typeof body === 'string' ? body : body instanceof ArrayBuffer || ArrayBuffer.isView(body) ? new TextDecoder().decode(body) : undefined
  if (text === undefined) return undefined
  let parsed: { method?: unknown, params?: unknown, id?: unknown }
  try {
    parsed = JSON.parse(text) as typeof parsed
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || typeof parsed.method !== 'string' || !Array.isArray(parsed.params)) return undefined
  const at = BLOCK_PARAMETER[parsed.method]
  if (at === undefined) return undefined
  const block = parsed.params[at] as { blockHash?: unknown } | undefined
  if (typeof block !== 'object' || block === null || typeof block.blockHash !== 'string' || !BLOCK_HASH.test(block.blockHash)) return undefined
  return { key: `${parsed.method} ${JSON.stringify(parsed.params)}`, id: parsed.id }
}

/** One request's answer, made from what was stored: the id is the request's own. */
function answerOf (stored: Stored, id: unknown): Response {
  if (!stored.ok) return new Response(stored.text, { status: stored.status, headers: stored.headers })
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: stored.result }), { status: 200, headers: { 'content-type': 'application/json' } })
}

async function storedFrom (response: Response): Promise<Stored> {
  const text = await response.text()
  const failure = (): Stored => ({ ok: false, status: response.status, headers: [...response.headers].filter(([name]) => name.toLowerCase() === 'content-type' || name.toLowerCase() === 'retry-after'), text, size: 0 })
  if (!response.ok) return failure()
  try {
    const parsed = JSON.parse(text) as { result?: unknown, error?: unknown }
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && parsed.error === undefined && parsed.result !== undefined ? { ok: true, result: parsed.result, size: text.length } : failure()
  } catch {
    return failure()
  }
}

export function pinnedReads (limits: { readonly entries?: number, readonly bytes?: number, readonly ttlMs?: number } = {}, now: () => number = Date.now): PinnedReads {
  const { entries: maxEntries = PINNED_LIMITS.entries, bytes: maxBytes = PINNED_LIMITS.bytes, ttlMs = PINNED_LIMITS.ttlMs } = limits
  const kept = new Map<string, Entry>()
  let held = 0

  const drop = (key: string): void => {
    const entry = kept.get(key)
    if (entry === undefined) return
    held -= entry.size
    kept.delete(key)
  }
  const trim = (): void => {
    for (const key of kept.keys()) {
      if (kept.size <= maxEntries && held <= maxBytes) return
      drop(key)
    }
  }

  const wrap = (send: WebFetch): WebFetch => async (url, init) => {
    const pinned = pinnedOf(init)
    if (pinned === undefined) return await send(url, init)
    let entry = kept.get(pinned.key)
    if (entry !== undefined && now() - entry.at > ttlMs) {
      drop(pinned.key)
      entry = undefined
    }
    if (entry === undefined) {
      const shared = new AbortController()
      const made: Entry = {
        shared, at: now(), waiting: 0, size: 0,
        pending: (async () => await storedFrom(await send(url, { ...init, signal: shared.signal })))()
      }
      entry = made
      kept.set(pinned.key, made)
      made.pending.then((stored) => {
        // A failure is no answer to keep; a request later asks the servers again. What was kept counts once it is known.
        if (kept.get(pinned.key) !== made) return
        if (!stored.ok) { drop(pinned.key); return }
        made.size = stored.size
        held += stored.size
        trim()
      }, () => { if (kept.get(pinned.key) === made) drop(pinned.key) })
    } else {
      // Most recently asked is last to go.
      kept.delete(pinned.key)
      kept.set(pinned.key, entry)
    }
    const waited = entry
    waited.waiting++
    try {
      return answerOf(await unlessAborted(waited.pending, init?.signal), pinned.id)
    } finally {
      if (--waited.waiting === 0) {
        // Nobody waits any longer: a request still out is no use to anyone, and what it would have left is not kept.
        waited.shared.abort(new DOMException('no one is waiting for it', 'AbortError'))
        if (kept.get(pinned.key) === waited && waited.size === 0) drop(pinned.key)
      }
    }
  }

  return {
    wrap,
    forget: () => {
      kept.clear()
      held = 0
    }
  }
}
