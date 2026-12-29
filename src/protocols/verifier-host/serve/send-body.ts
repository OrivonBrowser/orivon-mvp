// Sends a verified file to the client: small files are read whole and held
// against a per-partition budget before a byte is written, large ones are
// streamed, and a file whose leaf the caller named is checked first.

import { createHash } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { MAX_ASSET_BYTES } from '../../../broker/policy/bundle-hash.js'
import type { GatheredFile } from '../../resolution/providers.js'
import { DDOC_MISMATCH, FAILURE_HEADER } from '../../../loader/fetch/content-root.js'
import { MAX_BUFFERED_BYTES } from './buffer-budget.js'
import type { BufferBudget } from './buffer-budget.js'
import { cutOff } from './client-left.js'
import { checkLeaf, sliceChunks } from './leaf-check.js'
import { readWithRetries } from './retry.js'
import type { RoutePace } from '../../route-pace.js'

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

/** How long the oldest read of a site, among those holding a checked file as its bytes arrive, waits for room in the buffer budget with nothing in the budget moving before its file is refused: a refused script breaks the app. Time spent waiting for the file's bytes is not counted, and the reads behind it wait their turn with no limit of their own. */
const LEAF_CHECK_WAIT_MS = 10_000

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
async function collect (body: AsyncIterable<Uint8Array>, bytes?: (total: number) => void): Promise<Uint8Array[]> {
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of body) {
    chunks.push(chunk)
    total += chunk.length
    bytes?.(total)
  }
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
 * an already-collected array or the body's own async generator. Whether
 * every chunk was written. */
async function writeChunks (res: ServerResponse, chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>, bytes?: (total: number) => void): Promise<boolean> {
  let total = 0
  let whole = true
  for await (const chunk of chunks) {
    if (res.destroyed) { whole = false; break }
    if (!res.write(chunk) && !await drained(res)) { whole = false; break }
    total += chunk.length
    bytes?.(total)
  }
  res.end()
  return whole
}

/**
 * `writeChunks`, but with a flat deadline on top: a client that has not
 * finished taking the response by then never gets to keep the reservation
 * `sendBody` holds for it, whatever progress it made before the deadline.
 * Whether every chunk was written.
 */
async function writeBufferedChunks (res: ServerResponse, chunks: Uint8Array[], deadlineMs: number): Promise<boolean> {
  const timer = setTimeout(() => {
    cutOff(res, new Error('the client did not finish reading this response within the deadline'))
  }, deadlineMs)
  timer.unref()
  try {
    return await writeChunks(res, chunks)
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
 * buffer budget is given back: a streamed file (an install, or one past `MAX_BUFFERED_BYTES`) is never told. `bytes`, when given, is told how
 * many bytes of the body have come in (a file read whole) or have been sent (a streamed one), as they do.
 * Whether the body went out whole: false when the verifier was too busy to hold it, the client left or let the deadline pass before taking it, or a streamed body broke.
 */
export async function sendBody (res: ServerResponse, status: number, headers: Record<string, string>, file: GatheredFile, reopen: () => Promise<GatheredFile>, length: number, budget: BufferBudget, partition: string | undefined, bufferedResponseDeadlineMs: number, forInstall: boolean, plan: ReadPlan, whole?: (digest: string) => void, bytes?: (total: number) => void): Promise<boolean> {
  // An install is streamed whatever the size: it checks every byte itself and
  // refuses a short body, and it gives up on a response that sends nothing for
  // a while, which a file gathered whole from slow gateways would do.
  if (length <= MAX_BUFFERED_BYTES && !forInstall) {
    if (!budget.reserve(partition, length)) {
      res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'retry-after': '1' }).end('the verifier is holding too many responses right now')
      return false
    }
    let sent: Uint8Array[] | undefined
    let taken = false
    try {
      // Read (and, in doing so, verify) the whole body before anything is
      // written, so a failure past this point is still caught below and
      // turned into an error page rather than left as a half-sent document.
      // A read that fails because nothing answered in time is made again, from the blocks already held, before it is an error page.
      const chunks = await readWithRetries(async (n) => await collect((n === 0 ? file : await reopen()).body, bytes), plan.route, plan.left, plan.retries)
      res.writeHead(status, headers)
      taken = await writeBufferedChunks(res, chunks, bufferedResponseDeadlineMs)
      sent = chunks
    } finally {
      budget.release(partition, length)
    }
    if (whole !== undefined && sent !== undefined) whole(digestOf(sent))
    return taken
  }
  // Too large to hold: stream it, and cut the connection on a failure, so
  // Content-Length tells Chromium the response is incomplete. Leaving the
  // loop early ends the body's generator, which releases its blocks.
  res.writeHead(status, headers)
  try {
    return await writeChunks(res, file.body, bytes)
  } catch (error) {
    cutOff(res, error instanceof Error ? error : new Error(String(error)))
    return false
  }
}

/** A file that is not the one the declared tree names: nothing of it is sent, and the answer says it was the tree that failed. */
function sendNotDeclared (res: ServerResponse, path: string): void {
  res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': SERVED_CONTENT_CSP, [FAILURE_HEADER]: DDOC_MISMATCH }).end(`${path} is not the file the declared tree names`)
}

/**
 * A file whose leaf the caller named: read whole (and so verified against its address) and hashed before a byte is
 * sent. A file of any size an app may carry is held, because a leaf cannot be known from a prefix; a larger one cannot
 * be a declared file and is answered as a mismatch without being read. On a mismatch nothing of it is sent and the
 * answer says it was the declared tree that failed, which the caller treats as bad data. Whether the file went out whole: false for every answer
 * but the file itself, and for a file the client did not take.
 */
export async function sendChecked (res: ServerResponse, host: string, target: string, expected: string, status: number, headers: Record<string, string>, file: GatheredFile, reopen: () => Promise<GatheredFile>, range: { readonly start: number, readonly end: number } | undefined, head: boolean, budget: BufferBudget, partition: string | undefined, bufferedResponseDeadlineMs: number, plan: ReadPlan): Promise<boolean> {
  if (file.size > MAX_ASSET_BYTES) {
    sendNotDeclared(res, target.split(/[?#]/, 1)[0] ?? target)
    return false
  }
  // Held against the app's own origin, never the shared key, and taken as the bytes arrive: a large cold file must not
  // keep its whole size from the scripts the page asked for beside it.
  const key = partition ?? `https://${host}`
  const reader = budget.enter(key)
  let held = 0
  /** Every chunk of the file, or undefined once the buffer budget has no room for it. */
  const gather = async (source: GatheredFile): Promise<Uint8Array[] | undefined> => {
    const chunks: Uint8Array[] = []
    for await (const chunk of source.body) {
      if (!await budget.takeWithin(key, chunk.length, LEAF_CHECK_WAIT_MS, reader, plan.left)) return undefined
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
    budget.leave(key, reader)
    if (chunks === undefined) {
      if (!plan.left.aborted) console.error('[verifier] a checked file was refused for lack of room in the buffer budget of its site')
      res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'retry-after': '1' }).end('the verifier is holding too many responses right now')
      return false
    }
    const verdict = await checkLeaf(host, target, file.size, chunks, expected)
    if (!verdict.ok) {
      sendNotDeclared(res, verdict.path)
      return false
    }
    if (head) {
      res.writeHead(status, headers).end()
      return true
    }
    res.writeHead(status, headers)
    return await writeBufferedChunks(res, range === undefined ? chunks : sliceChunks(chunks, range.start, range.end), bufferedResponseDeadlineMs)
  } finally {
    budget.release(key, held)
    budget.leave(key, reader)
  }
}

/** How a request's file is read again when nothing answered: the route's patience, whether the page that asked is still there, and how many more reads. */
export interface ReadPlan {
  readonly route: RoutePace
  readonly left: AbortSignal
  readonly retries: number
}
