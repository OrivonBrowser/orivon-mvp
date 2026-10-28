// Sends a verified file to the client: small files are read whole and held
// against a per-partition budget before a byte is written, large ones are
// streamed, and a file whose leaf the caller named is checked first.

import { createHash } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import type { GatheredFile } from '../../resolution/providers.js'
import { DDOC_MISMATCH, FAILURE_HEADER } from '../../../loader/fetch/content-root.js'
import { checkLeaf, sliceChunks } from './leaf-check.js'
import { readWithRetries } from './retry.js'
import type { RoutePace } from '../../route-pace.js'

/** A file up to this size is read and verified whole before its first byte is sent to a page, so a failure is an error page, never half a document. */
export const MAX_BUFFERED_BYTES = 16 * 1024 * 1024

/**
 * The most ONE partition's requests hold at once on the buffer-then-send
 * path below. A file's chunks are views into blocks the cache already owns,
 * so buffering one costs little beyond holding those references -- but a
 * page that opens many requests before reading any of them queues one
 * pending response per socket, and `MAX_BUFFERED_BYTES` alone only bounds
 * ONE of those, never their sum. Four files' worth covers ordinary
 * concurrent tabs on one site; past it, THAT site's own further requests are
 * refused with `503` rather than added to the pile -- never another site's,
 * which is exactly what one shared, unpartitioned budget would cost every
 * OTHER `.eth`/`ipfs://` page the moment one page opened enough requests
 * and never read them.
 */
const MAX_PARTITION_BUFFERED_BYTES = 4 * MAX_BUFFERED_BYTES

/**
 * The most every partition's requests hold at once, combined -- a backstop
 * against many partitions each spending up to their own share at the same
 * time, not a limit any single well-behaved partition should ever reach on
 * its own.
 */
const MAX_TOTAL_BUFFERED_BYTES = 16 * MAX_BUFFERED_BYTES

/**
 * How long a buffered response's reservation may be held waiting for the
 * client to take it, counted from the first byte written to the socket.
 * Nothing here bounds how long a *read* connection may take -- only an
 * unread one, which is what spends the shared budget for nothing: 30s is
 * far past any ordinary page's own read of a same-machine loopback
 * response, and short enough that a page opening several `.eth` popups and
 * never reading any of them frees each partition's share within one such
 * page's own lifetime, rather than however long the tab stays open.
 */
export const BUFFERED_RESPONSE_DEADLINE_MS = 30_000

/** How long each chunk of a file whose leaf is checked waits for room in the buffer budget before the file is refused: a page loads many files at once, and a refused script breaks the app. The wait is counted per chunk, not from the start of the request, because on a slow route the chunks arrive minutes apart. */
const LEAF_CHECK_WAIT_MS = 10_000
const BUDGET_POLL_MS = 25

/**
 * Buffered bytes held right now, kept per partition (the same key
 * `sites.ts` mounts by) so one page's unread requests cost only that
 * page's own budget, plus a combined total across every partition. A
 * request with no partition (`partitionOf` returning undefined) shares one
 * bucket, keyed by the empty string, which no real partition ever is.
 */
export class BufferBudget {
  private readonly perPartition = new Map<string, number>()
  private total = 0

  /** True and reserved if both this partition's own budget and the global
   * backstop have room; false and unchanged otherwise. */
  reserve (partition: string | undefined, length: number): boolean {
    const key = partition ?? ''
    const current = this.perPartition.get(key) ?? 0
    if (current + length > MAX_PARTITION_BUFFERED_BYTES || this.total + length > MAX_TOTAL_BUFFERED_BYTES) return false
    this.perPartition.set(key, current + length)
    this.total += length
    return true
  }

  /** `reserve`, waiting up to `waitMs` for a response held by someone else to finish and free its share. */
  async reserveWithin (partition: string | undefined, length: number, waitMs: number): Promise<boolean> {
    const until = Date.now() + waitMs
    while (!this.reserve(partition, length)) {
      if (Date.now() >= until) return false
      await new Promise((resolve) => setTimeout(resolve, BUDGET_POLL_MS))
    }
    return true
  }

  release (partition: string | undefined, length: number): void {
    const key = partition ?? ''
    const remaining = (this.perPartition.get(key) ?? 0) - length
    if (remaining > 0) this.perPartition.set(key, remaining)
    else this.perPartition.delete(key)
    this.total -= length
  }
}

/**
 * Every response says the page came from the public internet, whatever
 * loopback address served it, so a protocol's page never gains a local page's
 * reach once Chromium enforces Local Network Access (A252).
 */
export const PUBLIC_ADDRESS_CSP = 'treat-as-public-address'

/** Served content, and the error page shown in its place, may be framed only by their own origin: nothing else has a reason to embed either. Chromium ignores frame-ancestors on a redirect with no body, so redirectTo does not send it. */
export const FRAME_ANCESTORS_SELF_CSP = "frame-ancestors 'self'"

/** Every served-content response's CSP, whether it carries a body or answers a 304: a cached copy from before this existed must not keep revalidating under its old headers. */
export const SERVED_CONTENT_CSP = `${PUBLIC_ADDRESS_CSP}; ${FRAME_ANCESTORS_SELF_CSP}`

/**
 * Every chunk a body yields, held as the view it already is: never copied
 * into one fresh buffer, so buffering a file some other request already
 * verified costs only the references, not another `length` bytes.
 */
async function collect (body: AsyncIterable<Uint8Array>): Promise<Uint8Array[]> {
  const chunks: Uint8Array[] = []
  for await (const chunk of body) chunks.push(chunk)
  return chunks
}

/** True once the socket can take more, false if the client went away first: a closed socket never drains. */
async function drained (res: ServerResponse): Promise<boolean> {
  return await new Promise((resolve) => {
    const settle = (writable: boolean): void => {
      res.off('drain', onDrain)
      res.off('close', onClose)
      resolve(writable)
    }
    const onDrain = (): void => { settle(true) }
    const onClose = (): void => { settle(false) }
    res.once('drain', onDrain)
    res.once('close', onClose)
  })
}

/** Writes chunks to the socket in order, waiting out backpressure between
 * them; stops early, without error, once the client is gone. Takes either
 * an already-collected array or the body's own async generator. */
async function writeChunks (res: ServerResponse, chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): Promise<void> {
  for await (const chunk of chunks) {
    if (res.destroyed) break
    if (!res.write(chunk) && !await drained(res)) break
  }
  res.end()
}

/**
 * `writeChunks`, but with a flat deadline on top: a client that has not
 * finished taking the response by then never gets to keep the reservation
 * `sendBody` holds for it, whatever progress it made before the deadline.
 */
async function writeBufferedChunks (res: ServerResponse, chunks: Uint8Array[], deadlineMs: number): Promise<void> {
  const timer = setTimeout(() => {
    res.destroy(new Error('the client did not finish reading this response within the deadline'))
  }, deadlineMs)
  timer.unref()
  try {
    await writeChunks(res, chunks)
  } finally {
    clearTimeout(timer)
  }
}

/** The SHA-256 of `chunks`, in hex. */
function digestOf (chunks: readonly Uint8Array[]): string {
  const hash = createHash('sha256')
  for (const chunk of chunks) hash.update(chunk)
  return hash.digest('hex')
}

/**
 * `whole`, when given, is told the SHA-256 of a file that was read whole and sent, once the response is over and its share of the
 * buffer budget is given back: a streamed file (an install, or one past `MAX_BUFFERED_BYTES`) is never told.
 */
export async function sendBody (res: ServerResponse, status: number, headers: Record<string, string>, file: GatheredFile, reopen: () => Promise<GatheredFile>, length: number, budget: BufferBudget, partition: string | undefined, bufferedResponseDeadlineMs: number, forInstall: boolean, plan: ReadPlan, whole?: (digest: string) => void): Promise<void> {
  // An install is streamed whatever the size: it checks every byte itself and
  // refuses a short body, and it gives up on a response that sends nothing for
  // a while, which a file gathered whole from slow gateways would do.
  if (length <= MAX_BUFFERED_BYTES && !forInstall) {
    if (!budget.reserve(partition, length)) {
      res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'retry-after': '1' }).end('the verifier is holding too many responses right now')
      return
    }
    let sent: Uint8Array[] | undefined
    try {
      // Read (and, in doing so, verify) the whole body before anything is
      // written, so a failure past this point is still caught below and
      // turned into an error page rather than left as a half-sent document.
      // A read that fails because nothing answered in time is made again, from the blocks already held, before it is an error page.
      const chunks = await readWithRetries(async (n) => await collect((n === 0 ? file : await reopen()).body), plan.route, plan.left, plan.retries)
      res.writeHead(status, headers)
      await writeBufferedChunks(res, chunks, bufferedResponseDeadlineMs)
      sent = chunks
    } finally {
      budget.release(partition, length)
    }
    if (whole !== undefined && sent !== undefined) whole(digestOf(sent))
    return
  }
  // Too large to hold: stream it, and cut the connection on a failure, so
  // Content-Length tells Chromium the response is incomplete. Leaving the
  // loop early ends the body's generator, which releases its blocks.
  res.writeHead(status, headers)
  try {
    await writeChunks(res, file.body)
  } catch (error) {
    res.destroy(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * A file whose leaf the caller named: read whole (and so verified against its address) and hashed before a byte is
 * sent. A file of any size is held, up to the largest an app may carry, because a leaf cannot be known from a
 * prefix. On a mismatch nothing of it is sent and the answer says it was the declared tree that failed, which the
 * caller treats as bad data.
 */
export async function sendChecked (res: ServerResponse, host: string, target: string, expected: string, status: number, headers: Record<string, string>, file: GatheredFile, reopen: () => Promise<GatheredFile>, range: { readonly start: number, readonly end: number } | undefined, head: boolean, budget: BufferBudget, partition: string | undefined, bufferedResponseDeadlineMs: number, plan: ReadPlan): Promise<void> {
  // Held against the app's own origin, never the shared key, and taken as the bytes arrive: a large cold file must not
  // keep its whole size from the scripts the page asked for beside it.
  const key = partition ?? `https://${host}`
  let held = 0
  /** Every chunk of the file, or undefined once the buffer budget has no room for it. */
  const gather = async (source: GatheredFile): Promise<Uint8Array[] | undefined> => {
    const chunks: Uint8Array[] = []
    for await (const chunk of source.body) {
      if (!await budget.reserveWithin(key, chunk.length, LEAF_CHECK_WAIT_MS)) return undefined
      held += chunk.length
      chunks.push(chunk)
    }
    return chunks
  }
  try {
    const chunks = await readWithRetries(async (n) => {
      // What an earlier read held is given back before the file is read again.
      budget.release(key, held)
      held = 0
      return await gather(n === 0 ? file : await reopen())
    }, plan.route, plan.left, plan.retries)
    if (chunks === undefined) {
      res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'retry-after': '1' }).end('the verifier is holding too many responses right now')
      return
    }
    const verdict = await checkLeaf(host, target, file.size, chunks, expected)
    if (!verdict.ok) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': SERVED_CONTENT_CSP, [FAILURE_HEADER]: DDOC_MISMATCH }).end(`${verdict.path} is not the file the declared tree names`)
      return
    }
    if (head) {
      res.writeHead(status, headers).end()
      return
    }
    res.writeHead(status, headers)
    await writeBufferedChunks(res, range === undefined ? chunks : sliceChunks(chunks, range.start, range.end), bufferedResponseDeadlineMs)
  } finally {
    budget.release(key, held)
  }
}

/** How a request's file is read again when nothing answered: the route's patience, whether the page that asked is still there, and how many more reads. */
export interface ReadPlan {
  readonly route: RoutePace
  readonly left: AbortSignal
  readonly retries: number
}
