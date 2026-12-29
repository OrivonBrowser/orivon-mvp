// The `CONTROL_CHANNEL` request/timeout machinery every `orivon.*` method
// needs, net and non-net alike -- split out of ./orivon.ts under
// code-guidelines.md Rule 2 so ./net.ts can share it without an
// import cycle back through ./orivon.ts. See ./README.md's Design
// notes for the rest of this split.

import { ipcRenderer } from 'electron'
import { CONTROL_CHANNEL, NO_BUDGET } from '../../main/channels.js'
import { LIMITS, USE_LIMITS } from '../../contracts/index.js'
import type { RequestEnvelope, ResponseEnvelope } from '../../contracts/ipc.js'
import { toOrivonError } from '../orivon-error.js'
import { argumentTooLarge } from './argument-size.js'
import { FILE_CALL_METHODS, createFileTurns } from '../../shared/file-turns.js'

/** Every call through `call()` below carries an explicit timeout (../../contracts/ipc.ts's rule 2) -- this is where each capability's own budget is picked. */
export const TIMEOUT_MS = {
  /** app.manifest / app.grants: broker-local reads, no I/O of their own. */
  metadata: 5_000,
  /**
   * Every file call (FILE_CALL_METHODS). A disk, or a browser that is busy, answers late and still answers: a call given up on
   * might be carried out all the same, and the app would take a file that is there for one that could not be reached.
   * So it waits as a program's call waits on its system. What ends one is its answer, the page leaving, or the browser saying that it does not have it
   * (`watchFileCall` below).
   */
  fs: NO_BUDGET,
  /** id.publicKey / id.sign: WebCrypto plus a keychain read, no network I/O -- metadata's own budget covers it with room to spare. */
  id: 5_000,
  /**
   * net.connect / net.close / net.setNoDelay / net.setKeepAlive. Must
   * exceed node-adapters.ts's own DIAL_TIMEOUT_MS (30_000) and the dial
   * budget of a route that declares one (a tunnel's 110_000, main/route/integration-tunnel-server.ts) -- otherwise a
   * legitimately slow dial reports THIS timeout instead of the broker's
   * real 'timeout' answer, discarding the more specific error for a less
   * useful one.
   */
  net: 115_000,
  /**
   * app.nextOpenUrl: ./open-url.ts's long poll. The shell ends each wait after 25 s (`OPEN_URL_POLL_MS`), so this
   * budget is always the later of the two and the answer is the shell's own, null for "none yet".
   */
  openUrl: 30_000,
  /**
   * app.requestGrant: a native dialog awaiting a human decision, not I/O --
   * no natural bound exists, but contracts/ipc.ts's rule 2 requires one
   * anyway. Generous rather than tuned: `withTimeout` (../broker/transport/
   * ipc.ts) never cancels the underlying prompt when this fires, so a
   * person who takes longer than this still gets their grant, just not
   * this call's own resolved value -- see that function's own doc. AI
   * recommendation, not an owner decision -- open-questions.md A140.
   */
  grant: 120_000,
  /** web.openContext (ADR-0019): opens a real WebContentsView and loads a data: URL at the requested origin -- no LIMITS constant bounds this explicitly, so a generous, net.connect-shaped budget is used instead. */
  webOpen: 35_000,
  /** web.evaluate -- MUST EXCEED LIMITS.webContextEvaluateMs, the broker's own real 'timeout', for the same reason `net`'s own budget must exceed node-adapters.ts's DIAL_TIMEOUT_MS: otherwise this transport-level fallback fires first and discards the broker's more specific answer. */
  webEvaluate: LIMITS.webContextEvaluateMs + 5_000,
  /** web.close -- a plain teardown, no I/O of its own beyond closing the host's view. */
  webClose: 10_000,
  /** web.setEmbedScript (ADR-0039): stores a string in the broker, up to LIMITS.embedScriptBytes across IPC -- no I/O of its own. */
  webSetEmbedScript: 15_000,
  /**
   * web.awaitClose -- ./web.ts's own long-poll loop (see that
   * file's header): each iteration waits this long for the context to
   * actually close before the loop reissues the call, so a context that
   * simply never closes costs one request roughly every LIMITS.
   * webContextIdleMs, not an unbounded pending IPC call. Set just past the
   * idle timer itself so an idle-close is normally caught on the FIRST
   * iteration rather than always looping once.
   */
  webAwaitClose: LIMITS.webContextIdleMs + 5_000,
  /**
   * secrets.available / secrets.encrypt / secrets.decrypt (ADR-0033): the
   * FIRST call in a session can block on Electron's async `safeStorage`
   * actually reaching the OS keyring -- a macOS Keychain prompt, or an
   * unlock dialog on Linux -- which is a person's own reaction time, not
   * I/O. Generous like `grant`'s own budget, but well short of it: this is
   * a background unlock, not a decision a person is asked to make.
   */
  secrets: 60_000,
  /**
   * trust.websiteScore (ADR-0058). Must exceed the broker's own worst case, so the broker's specific answer is never
   * replaced by this transport-level one: a `.eth` name the verifier takes up to 25 s to prove, then the provider's
   * description and one bucket file at 10 s each, 45 s in all, with room to spare.
   */
  trust: 60_000,
  /**
   * use.request: the question about a standard. It ends when the person answers it or the page leaves, so the page sets no clock of its own
   * (`NO_BUDGET`, ../../main/channels.ts).
   */
  useAsk: NO_BUDGET,
  /**
   * use.call of a function that declares a deadline. Must exceed USE_LIMITS.maxCallMs (60 s), the latest deadline the broker sets for a
   * handle call, so the broker's own `timeout` reaches the page and not this one. A function that declares none, an Account's, which
   * waits for a person, carries `NO_BUDGET` instead (./use.ts's `useCallBridge`): the page cannot lengthen a deadline by sending none,
   * because the broker applies the function's own whatever the envelope says.
   */
  useCall: 65_000,
  /**
   * use.stream (the request that opens a stream, which answers once its provider has sent a first item) and use.next (one read). Each must
   * exceed USE_LIMITS.streamIdleMs, the longest the browser waits for an item, so the broker's own `timeout` reaches the page and not this one.
   */
  useStream: USE_LIMITS.streamIdleMs + 5_000,
  useNext: USE_LIMITS.streamIdleMs + 5_000,
  /**
   * fetch.open: the whole of a read's head, which the broker bounds by `LIMITS.fetchHeadMs`. Must exceed it, so the broker's own `timeout`
   * reaches the page and not this one. The body's port is awaited after the head, on its own timer (../ports/socket-bridge.ts).
   */
  fetch: LIMITS.fetchHeadMs + 5_000,
  /**
   * pay.request: the question about the site's right to ask for payments, then an answer as soon as the payment has an id; the sheet is
   * read through `payStatus`, never waited for here. The question ends when the person answers it or the page leaves (`NO_BUDGET`).
   */
  payAsk: NO_BUDGET,
  /**
   * integrations.install: the read of the package's files, then the sheet the person answers, which has no deadline below it in the browser (a sheet left
   * open ends when the call is abandoned). Kept above `useAsk`, so a person who reads the sheet for two minutes still gets the answer they gave.
   */
  integrationsInstall: 190_000,
  /**
   * pay.status: ./pay.ts's long poll. The shell ends each wait after 25 s (`PAY_STATUS_POLL_MS`), so this budget is always the later of
   * the two and a quiet poll answers with the status it started from, never `timeout`.
   */
  payStatus: 30_000,
  /**
   * door.request: one call of a page door (`window.<name>` a Crypto declared). It can ask the person a question, then a signature, then broadcast, and each of those waits for a
   * person or an Account, so the page sets no clock of its own (`NO_BUDGET`): the call ends when main answers, the person cancels, or the page leaves.
   */
  door: NO_BUDGET,
  /** door.wait: the long poll on a door's events. Main ends each wait by its own clock, so this budget is always the later of the two. */
  doorWait: 30_000
} as const

/** Electron's structured-clone refusal: the ARGUMENT was bad, which is the app's to fix, not a broker fault. */
function isCloneFailure (error: unknown): error is Error {
  return error instanceof Error && (error.name === 'DataCloneError' || /could not be cloned/i.test(error.message))
}

/**
 * Settles with a synthetic failure ResponseEnvelope -- 'timeout' if `promise`
 * has not settled within `timeoutMs`, 'invalid' if the argument could not be
 * serialised, 'internal' for any other rejection -- rather than ever
 * rejecting itself. That gives `call()` below exactly one place that turns a
 * failure envelope into a thrown OrivonError, regardless of which way the
 * underlying call failed. A raw rejection (Electron's own internal string)
 * must never reach the page unwrapped -- contracts/errors.ts requires every
 * rejection an app sees to be OrivonError-shaped so an exhaustive
 * `switch (e.code)` works.
 */
async function raceTimeout<T> (promise: Promise<ResponseEnvelope<T>>, timeoutMs: number, method: string): Promise<ResponseEnvelope<T>> {
  return await new Promise((resolve) => {
    // `NO_BUDGET` arms nothing: a timer given `Infinity` fires at once.
    const timer = Number.isFinite(timeoutMs)
      ? setTimeout(() => {
        resolve({ id: '', ok: false, code: 'timeout', message: `control call exceeded its ${timeoutMs}ms budget` })
      }, timeoutMs)
      : undefined
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error: unknown) => {
        clearTimeout(timer)
        if (isCloneFailure(error)) {
          resolve({ id: '', ok: false, code: 'invalid', message: `orivon: ${method}'s argument could not be sent (${error.message})` })
          return
        }
        // The isolated world's OWN console -- contextIsolation means the
        // page cannot see or intercept this call.
        console.error('[orivon] control call failed', error)
        resolve({ id: '', ok: false, code: 'internal', message: 'control call failed' })
      }
    )
  })
}

/** How long a file call waits before the page asks the browser whether it still has it, and between two such questions. */
export const FILE_LIFE_MS = 15_000
/** The file calls sent and not answered: when each was sent, and what fails it. */
const unanswered = new Map<string, { readonly sentAt: number, readonly lost: () => void }>()
let asking: ReturnType<typeof setTimeout> | undefined

/**
 * A file call has no time limit, and this transport can lose a message in silence. The browser is asked for a sign of life of the calls that have waited long. It
 * handles requests and sends answers in order, so a call it does not have, still unanswered when it says so, was lost. A browser that is busy answers
 * neither the call nor this, and both are waited for.
 */
function askForLife (): void {
  asking = undefined
  if (unanswered.size === 0) return
  asking = setTimeout(askForLife, FILE_LIFE_MS)
  const before = performance.now() - FILE_LIFE_MS
  const requestIds = [...unanswered].flatMap(([id, { sentAt }]) => sentAt <= before ? [id] : [])
  if (requestIds.length === 0) return
  const question: RequestEnvelope<unknown> = { id: `r${++nextRequestId}`, method: 'fs.alive', payload: { requestIds }, timeoutMs: FILE_LIFE_MS }
  ;(ipcRenderer.invoke(CONTROL_CHANNEL, question) as Promise<ResponseEnvelope<unknown>>).then((answer) => {
    if (answer.ok && Array.isArray(answer.result)) for (const id of answer.result) unanswered.get(id as string)?.lost()
  }, () => {})
}

/** Settles once the browser has answered: what a silent port asks to tell a dead transport from a busy browser (../ports/silence.ts). */
export async function browserAnswers (): Promise<void> {
  const question: RequestEnvelope<unknown> = { id: `r${++nextRequestId}`, method: 'fs.alive', payload: { requestIds: [] }, timeoutMs: FILE_LIFE_MS }
  await ipcRenderer.invoke(CONTROL_CHANNEL, question)
}

/** `pending`, or a failure once the browser says that it does not have the call. */
async function watchFileCall<T> (id: string, pending: Promise<ResponseEnvelope<T>>): Promise<ResponseEnvelope<T>> {
  return await new Promise((resolve, reject) => {
    unanswered.set(id, { sentAt: performance.now(), lost: () => { unanswered.delete(id); resolve({ id, ok: false, code: 'internal', message: 'the answer to this file call was lost' }) } })
    asking ??= setTimeout(askForLife, FILE_LIFE_MS)
    pending.finally(() => { unanswered.delete(id) }).then(resolve, reject)
  })
}

/** Sends the cancel of `method`'s kind (`use.cancel` for a `use.*` call, `net.cancel` for a dial) for `requestId` when the page abandons it. Best effort: a cancel that fails leaves the request to run to its own timeout. */
function watchForAbandon (channel: string, onAbandon: OnAbandon, method: string, requestId: string): void {
  const cancelMethod = method.startsWith('use.') ? 'use.cancel' : 'net.cancel'
  try {
    onAbandon(() => { sendCancel(channel, cancelMethod, requestId) })
  } catch { /* a page-side listener that throws must not fail the call */ }
}

/** One cancel of the request `requestId`. Best effort. */
export function sendCancel (channel: string, cancelMethod: 'use.cancel' | 'net.cancel', requestId: string): void {
  const cancel: RequestEnvelope<unknown> = { id: `r${++nextRequestId}`, method: cancelMethod, payload: { requestId }, timeoutMs: TIMEOUT_MS.metadata }
  try { (ipcRenderer.invoke(channel, cancel) as Promise<unknown>).catch(() => {}) } catch { /* the call runs to its own timeout */ }
}

// A plain counter, not crypto.randomUUID(): the id only has to correlate a
// reply within this process's own ipcRenderer.invoke() call (which already
// does that matching itself), never anything security-relevant -- and
// randomUUID() is gated to secure contexts, which a plain http:// origin on
// a non-loopback host is not (ORIGIN_BEARING_SCHEMES, ../broker/policy/
// origin.js, includes http:). That would turn every control call into a
// thrown TypeError instead of an OrivonError, on a path smoke's loopback
// fixtures cannot reach.
let nextRequestId = 0

/** The ids `reserveRequestId` handed out that no request has been sent under yet. */
const reserved = new Set<string>()

/** An id for a request whose later requests must name it (a stream's reads), handed to `callOn` as `requestId`, which sends one request under it. */
export function reserveRequestId (): string {
  const id = `r${++nextRequestId}`
  reserved.add(id)
  return id
}

/**
 * What a page hands a cancellable call: `listen` runs its callback when the page abandons the call, at most once. The
 * broker then answers the pending request 'closed' (ADR-0071), so the cancel is a message, never a local rejection.
 */
export type OnAbandon = (listener: () => void) => void

/**
 * One round trip on `channel`: builds the envelope, races it against `timeoutMs`, and throws the real `OrivonError` on any failure shape.
 * The channel is CONTROL_CHANNEL for every page, through `call` below; a sealed integration host speaks the same envelope on a channel
 * of its own (../integration-host-net.ts).
 */
export async function callOn<TResult> (channel: string, method: string, payload: unknown, timeoutMs: number, onAbandon?: OnAbandon, requestId?: string): Promise<TResult> {
  // The broker refuses a second request under an id the frame still has open; no id is sent twice from here, because each comes from one counter and a named one is spent as it is sent.
  if (requestId !== undefined && !reserved.delete(requestId)) throw toOrivonError('invalid', { message: `orivon: ${method} names a request id that is not open for it` })
  if (argumentTooLarge(method, payload)) throw toOrivonError('limit', { message: `orivon: ${method}'s argument is too large` })
  const envelope: RequestEnvelope<unknown> = { id: requestId ?? `r${++nextRequestId}`, method, payload, timeoutMs }
  if (onAbandon !== undefined) watchForAbandon(channel, onAbandon, method, envelope.id)
  let pending: Promise<ResponseEnvelope<TResult>>
  // A serialisation refusal may be thrown rather than rejected; both take the same path.
  try { pending = ipcRenderer.invoke(channel, envelope) as Promise<ResponseEnvelope<TResult>> } catch (error) { pending = Promise.reject(error) }
  if (timeoutMs === NO_BUDGET && FILE_CALL_METHODS.has(method)) pending = watchFileCall(envelope.id, pending)
  const response = await raceTimeout(pending, timeoutMs, method)
  if (response.ok) return response.result
  throw toOrivonError(response.code, response.platformCode === undefined
    ? { message: response.message }
    : { message: response.message, platformCode: response.platformCode })
}

// A page sends only so many file calls at once; the rest wait here, in order, in the page's own process. So a burst of any
// size is not refused for being many. A whole-file write is the one that is sent past its turn (`sendWrite`).
const fileTurns = createFileTurns()

/** Whole-file writes unanswered at once, past their turns: what bounds the messages the browser receives from one page. */
export const EAGER_WRITES = 128
/** As `EAGER_WRITES`, for the bytes they carry: half of what the browser keeps waiting for one origin. */
export const EAGER_WRITE_BYTES = 256 * 1024 * 1024
let unansweredWrites = 0
let unansweredBytes = 0

/** What `data` makes the browser hold: the whole buffer a view keeps alive is what is sent. */
function bytesOf (payload: unknown): number | undefined {
  const data = (payload as { data?: unknown } | null | undefined)?.data
  return ArrayBuffer.isView(data) ? data.buffer.byteLength : undefined
}

/**
 * A whole-file write is sent in the turn it was asked, turn or no turn: a page may wait for the file to appear without
 * returning to its event loop, where no answer arrives to hand a turn on.
 */
async function sendWrite<TResult> (payload: unknown, timeoutMs: number): Promise<TResult> {
  const bytes = bytesOf(payload)
  let leave = fileTurns.tryEnter('fs.writeFile')
  if (leave === null && bytes !== undefined && unansweredWrites < EAGER_WRITES && unansweredBytes + bytes <= EAGER_WRITE_BYTES) {
    leave = fileTurns.enterNow('fs.writeFile')
  }
  leave ??= await fileTurns.enter('fs.writeFile')
  unansweredWrites += 1
  unansweredBytes += bytes ?? 0
  try {
    return await callOn<TResult>(CONTROL_CHANNEL, 'fs.writeFile', payload, timeoutMs)
  } finally {
    unansweredWrites -= 1
    unansweredBytes -= bytes ?? 0
    leave()
  }
}

/** One CONTROL_CHANNEL round trip. Every `orivon.*` method, here and in ./net.ts alike, calls through here. */
export async function call<TResult> (method: string, payload: unknown, timeoutMs: number, onAbandon?: OnAbandon, requestId?: string): Promise<TResult> {
  if (!FILE_CALL_METHODS.has(method)) return await callOn<TResult>(CONTROL_CHANNEL, method, payload, timeoutMs, onAbandon, requestId)
  if (method === 'fs.writeFile') return await sendWrite<TResult>(payload, timeoutMs)
  // A call with a free turn is sent in the same tick it was made.
  const leave = fileTurns.tryEnter(method) ?? await fileTurns.enter(method)
  try {
    return await callOn<TResult>(CONTROL_CHANNEL, method, payload, timeoutMs, onAbandon, requestId)
  } finally {
    leave()
  }
}
