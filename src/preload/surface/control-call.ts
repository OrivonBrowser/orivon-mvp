// The `CONTROL_CHANNEL` request/timeout machinery every `orivon.*` method
// needs, net and non-net alike -- split out of ./orivon.ts under
// code-guidelines.md Rule 2 so ./net.ts can share it without an
// import cycle back through ./orivon.ts. See ./README.md's Design
// notes for the rest of this split.

import { ipcRenderer } from 'electron'
import { CONTROL_CHANNEL } from '../../main/channels.js'
import { LIMITS } from '../../contracts/index.js'
import type { RequestEnvelope, ResponseEnvelope } from '../../contracts/ipc.js'
import { toOrivonError } from '../orivon-error.js'
import { argumentTooLarge } from './argument-size.js'
import { FILE_CALL_METHODS, LARGE_AT_ONCE, createFileTurns } from '../../shared/file-turns.js'

/** Every call through `call()` below carries an explicit timeout (../../contracts/ipc.ts's rule 2) -- this is where each capability's own budget is picked. */
export const TIMEOUT_MS = {
  /** app.manifest / app.grants: broker-local reads, no I/O of their own. */
  metadata: 5_000,
  /** fs.readFile / fs.writeFile: disk I/O, generous for a large file. */
  fs: 15_000,
  /** id.publicKey / id.sign: WebCrypto plus a keychain read, no network I/O -- metadata's own budget covers it with room to spare. */
  id: 5_000,
  /**
   * net.connect / net.close / net.setNoDelay / net.setKeepAlive. Must
   * exceed node-adapters.ts's own DIAL_TIMEOUT_MS (30_000) and the dial
   * budget of a route that declares one (the Nym tunnel's 110_000, main/route/nym-provider.ts) -- otherwise a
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
  trust: 60_000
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
    const timer = setTimeout(() => {
      resolve({ id: '', ok: false, code: 'timeout', message: `control call exceeded its ${timeoutMs}ms budget` })
    }, timeoutMs)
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

/** Sends `net.cancel` for `requestId` when the page abandons it. Best effort: a cancel that fails leaves the dial to run to its own timeout. */
function watchForAbandon (onAbandon: OnAbandon, requestId: string): void {
  try {
    onAbandon(() => {
      const cancel: RequestEnvelope<unknown> = { id: `r${++nextRequestId}`, method: 'net.cancel', payload: { requestId }, timeoutMs: TIMEOUT_MS.metadata }
      try { (ipcRenderer.invoke(CONTROL_CHANNEL, cancel) as Promise<unknown>).catch(() => {}) } catch { /* the call runs to its own timeout */ }
    })
  } catch { /* a page-side listener that throws must not fail the call */ }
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

/**
 * What a page hands a cancellable call: `listen` runs its callback when the page abandons the call, at most once. The
 * broker then answers the pending request 'closed' (ADR-0071), so the cancel is a message, never a local rejection.
 */
export type OnAbandon = (listener: () => void) => void

// A page sends only so many file calls at once; the rest wait here, in order, in the page's own process, and a call's
// time limit starts when it is sent. So a burst of any size is neither refused nor timed out for being many. A
// whole-file write is the one that is sent past its turn (`sendWrite`).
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
 * returning to its event loop, where no answer arrives to hand a turn on. Its time limit covers the writes sent ahead.
 */
async function sendWrite<TResult> (payload: unknown, timeoutMs: number): Promise<TResult> {
  const bytes = bytesOf(payload)
  let leave = fileTurns.tryEnter('fs.writeFile')
  let budget = timeoutMs
  if (leave === null && bytes !== undefined && unansweredWrites < EAGER_WRITES && unansweredBytes + bytes <= EAGER_WRITE_BYTES) {
    const now = fileTurns.enterNow('fs.writeFile')
    if (now !== null) {
      leave = now.leave
      budget = timeoutMs * (1 + Math.floor(now.ahead / LARGE_AT_ONCE))
    }
  }
  leave ??= await fileTurns.enter('fs.writeFile')
  unansweredWrites += 1
  unansweredBytes += bytes ?? 0
  try {
    return await send<TResult>('fs.writeFile', payload, budget)
  } finally {
    unansweredWrites -= 1
    unansweredBytes -= bytes ?? 0
    leave()
  }
}

/** One CONTROL_CHANNEL round trip: builds the envelope, races it against `timeoutMs`, and throws the real `OrivonError` on any failure shape. Every `orivon.*` method, here and in ./net.ts alike, calls through here. */
export async function call<TResult> (method: string, payload: unknown, timeoutMs: number, onAbandon?: OnAbandon): Promise<TResult> {
  if (argumentTooLarge(method, payload)) throw toOrivonError('limit', { message: `orivon: ${method}'s argument is too large` })
  if (!FILE_CALL_METHODS.has(method)) return await send<TResult>(method, payload, timeoutMs, onAbandon)
  if (method === 'fs.writeFile') return await sendWrite<TResult>(payload, timeoutMs)
  // A call with a free turn is sent in the same tick it was made.
  const leave = fileTurns.tryEnter(method) ?? await fileTurns.enter(method)
  try {
    return await send<TResult>(method, payload, timeoutMs, onAbandon)
  } finally {
    leave()
  }
}

async function send<TResult> (method: string, payload: unknown, timeoutMs: number, onAbandon?: OnAbandon): Promise<TResult> {
  const envelope: RequestEnvelope<unknown> = { id: `r${++nextRequestId}`, method, payload, timeoutMs }
  if (onAbandon !== undefined) watchForAbandon(onAbandon, envelope.id)
  let pending: Promise<ResponseEnvelope<TResult>>
  // A serialisation refusal may be thrown rather than rejected; both take the same path.
  try { pending = ipcRenderer.invoke(CONTROL_CHANNEL, envelope) as Promise<ResponseEnvelope<TResult>> } catch (error) { pending = Promise.reject(error) }
  const response = await raceTimeout(pending, timeoutMs, method)
  if (response.ok) return response.result
  throw toOrivonError(response.code, response.platformCode === undefined
    ? { message: response.message }
    : { message: response.message, platformCode: response.platformCode })
}
