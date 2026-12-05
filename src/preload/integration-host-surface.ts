// What `window.orivonIntegration` is made of, with no Electron in it: which document the preload is declared to run in, and the
// isolated-world half of the host's channel. Everything the page can call is a closure over state that stays in the isolated
// world (T17); nothing here keeps a reference the page could reach. The page-facing half is integration-host-world.ts.
import { AGENT_MODES, AGENT_PLAN_LIMITS, USE_LIMITS } from '../contracts/index.js'
import type { AgentMode, AgentPlanStep } from '../contracts/index.js'
import type { OrivonErrorCode } from '../contracts/errors.js'
import { MAX_CONDITION_ID_CHARS, conditionWordsOf } from '../integrations/condition-report.js'
import { MAX_FAILURE_DETAIL, failureDetailOf, isProofAsk, isProvenBlock, isStandardCode, parseToIntegration, replyCodeOf } from '../integrations/host-protocol.js'
import type { FromIntegration, ProofAsk, RowAsk, ToIntegration } from '../integrations/host-protocol.js'
import { PROGRESS_LINES_PER_SECOND } from '../integrations/progress-line.js'
import { MAX_STEP_DETAIL, fractionOf, lineOf } from '../protocols/resolution/progress.js'
import { toOrivonError } from './orivon-error.js'
import type { HostTunnel, HostTunnelBridge } from './integration-host-tunnel.js'
import type { StreamSource } from './surface/main-world-code-stream.js'

/** The slice of a `MessagePort` the host keeps. */
export interface ChannelEnd {
  start: () => void
  close: () => void
  postMessage: (message: unknown) => void
  onmessage: ((event: { readonly data: unknown, readonly ports?: readonly unknown[] }) => void) | null
}

/** The most functions one code's implementation may carry; a module defines a handful. */
const MAX_FUNCTIONS = 64
const MAX_CODE_LENGTH = 128
/** Messages held for a port that has not arrived yet; past this a request is refused. */
const MAX_QUEUED = 64
/** A request the browser never answers (a lost message) ends after the longest call it may take, and a margin. */
export const REQUEST_TIMEOUT_MS = USE_LIMITS.maxCallMs + 5_000
/** A read of a stream the browser never answers ends after the longest it waits for an item, and a margin. */
export const STREAM_READ_TIMEOUT_MS = USE_LIMITS.streamIdleMs + 5_000

/** The address the launch argument names, or undefined when there is none. */
export function declaredEntry (argv: readonly string[], prefix: string): string | undefined {
  const argument = argv.find((candidate) => candidate.startsWith(prefix))
  return argument === undefined ? undefined : argument.slice(prefix.length)
}

/** Whether this document is exactly the entry the host was declared to run; anything else gets no surface. */
export function isDeclaredEntry (href: string, entry: string | undefined): boolean {
  if (entry === undefined || entry === '') return false
  try {
    return new URL(entry).href === href
  } catch {
    return false
  }
}

/** What the host may provide: each code its declaration provides, with the functions the official module defines for the groups the page answers (never a group the browser answers itself). */
export type HostProvides = Readonly<Record<string, readonly string[]>>

/** The provides the launch argument names; anything unreadable is nothing, so the host provides nothing. */
export function declaredProvides (argv: readonly string[], prefix: string): HostProvides {
  const text = declaredEntry(argv, prefix)
  if (text === undefined) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const read: Record<string, readonly string[]> = Object.create(null) as Record<string, readonly string[]>
    for (const [code, names] of Object.entries(parsed)) {
      if (Array.isArray(names) && names.every((name) => typeof name === 'string')) read[code] = Object.freeze([...names as string[]])
    }
    return read
  } catch {
    return {}
  }
}

const refusal = (code: OrivonErrorCode, message: string, platformCode?: string): ReturnType<typeof toOrivonError> => toOrivonError(code, platformCode === undefined ? { message } : { message, platformCode })

/** What a function of a provided code is run through, in the main world: the answer, `{ ok: true, stream: true }` when it returned an async iterable, or the code it threw. */
export type HostDispatch = (id: number, fn: string, depth: number, deadlineAt: number, args: readonly unknown[], proof?: 'with' | 'only', row?: RowAsk, partition?: string) => Promise<unknown>
/** The next read of the async iterable call `id` returned, in the main world: `{ ok: true, done, value }` or the code it threw. */
export type HostPull = (id: number) => Promise<unknown>

/** What `use` answers for one code: its name, the functions of the groups the integration was granted and, among them, the ones that stream their result. */
export interface HostCodeSpec {
  readonly code: string
  readonly functions: readonly string[]
  readonly streams?: readonly string[]
}

/** The closures the main-world installer is handed. Every one throws or rejects with a plain object, which survives the bridge. */
export interface HostBridge {
  readonly provide: (code: string, names: readonly string[], dispatch: HostDispatch, abort: (id: number) => void, pull: HostPull) => void
  readonly use: (codes: readonly string[], groups: readonly string[] | undefined) => Promise<ReadonlyArray<HostCodeSpec | null>>
  /** With `proof`, resolves to `{ value, proven, block? }` as the browser answered it, for a call that asked for the proof beside the answer. */
  readonly callCode: (code: string, fn: string, args: readonly unknown[], serving: number | undefined, proof?: ProofAsk) => Promise<unknown>
  /** A call of a function that streams its result, as the closures a `CodeStream` is made from in the main world; the browser opens the stream and sends an item only when a read asks. */
  readonly callStream: (code: string, fn: string, args: readonly unknown[], serving: number | undefined) => StreamSource
  /** An AI agent's plan, as the browser asks the person about it. Present only in the host of an AI agent. */
  readonly plan?: (steps: readonly AgentPlanStep[]) => Promise<void>
  /** The mode the person has put the AI agent in, one of the four the contract names. Present only in the host of an AI agent. */
  readonly mode?: () => Promise<AgentMode>
  /**
   * Says what the call `id`, which this document is answering, is doing now. Whatever it is given: it never throws, and sends nothing for a call the browser did
   * not ask the lines of, a call that ended and text that is empty once cleaned. The text is cut to a hundred characters and cleaned; a fraction that is not
   * a number from 0 to 1 is left out; at most `PROGRESS_LINES_PER_SECOND` lines go in a second, and a line held back for that is replaced by the next.
   */
  readonly progress: (id: number, detail: unknown, fraction?: unknown) => void
  /**
   * What the integration says of how it stands: a report under `id` with `words`, or with none the clearing of `id`. Whatever it is given: it never throws. The words are cleaned and cut to the
   * eighty characters a person is shown (words that are no text, or empty once cleaned, go on as empty, which the browser drops and logs), an `id` is sent only as text of at most 64
   * characters, and the browser judges the id itself.
   */
  readonly condition: (id: unknown, words: unknown) => void
  /**
   * `CallRow.endpoint.fetch` for the call `serving`, which this document is answering: asks the browser to read a path of the server of the call's row, and resolves to the response as plain data
   * (`{ status, statusText, headers, body }`) for the main world to make a `Response` of. Rejects with the code the browser gave, or `closed` for a call that is not in flight.
   */
  readonly rowFetch?: (serving: number, path: unknown, init: unknown) => Promise<unknown>
  /** Registers the function the browser calls with the partitions it retired (`IntegrationCallContext.partition`). Once: a second registration is refused `invalid`. What the function throws is dropped. */
  readonly onForget: (handler: (partitions: readonly string[]) => void) => void
}

export interface HostRuntime {
  readonly bridge: HostBridge
  /** What `provideTunnel` ends in; present only in the host of a tunnel integration. */
  readonly tunnel: HostTunnelBridge | undefined
  /** Keeps the one end of the channel the browser hands over; a second one is closed unread. True when it was kept. */
  readonly accept: (port: ChannelEnd) => boolean
  /** The codes the page has provided, with the names of the functions it gave. */
  readonly provided: () => ReadonlyMap<string, readonly string[]>
  /** Tells the browser that the background instance of a component ended by itself, in `failure` or by returning. Held for the port like any message, and dropped when the queue is full. */
  readonly backgroundEnded: (failure: string | undefined) => void
}

interface Provided {
  readonly names: readonly string[]
  readonly dispatch: HostDispatch
  readonly abort: (id: number) => void
  readonly pull: HostPull
}

/** The lines of one call in flight: when the ones sent in the last second were, and the latest one not sent yet. */
interface Lines {
  readonly sentAt: number[]
  latest: { readonly detail: string, readonly fraction?: number } | undefined
  timer: ReturnType<typeof setTimeout> | undefined
}

interface Waiting {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
  readonly timer: ReturnType<typeof setTimeout>
  /** The request asked for proof beside the answer, which then resolves to the value with what the browser said of it. */
  readonly proof?: true
}

/**
 * The runtime of one host document. The page can provide only the codes its declaration provides, once each, and exactly the
 * functions `allowed` lists for the code, and cannot reach the channel: calls the browser sends are
 * run in the main world through the dispatcher `provide` handed over, and the answer goes back as a reply. A request made before
 * the port arrives is held and sent when it does. A tunnel host is given `makeTunnel`, which is handed the runtime's way to post.
 */
/** The steps of a plan as plain data: each a code, a function and a reason of text, copied so nothing the page holds travels. */
function planOf (steps: unknown): Array<{ code: string, fn: string, why: string }> {
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > AGENT_PLAN_LIMITS.steps) throw refusal('invalid', `a plan has 1 to ${String(AGENT_PLAN_LIMITS.steps)} steps`)
  return (steps as unknown[]).map((step) => {
    const given = typeof step === 'object' && step !== null && !Array.isArray(step) ? step as Record<string, unknown> : undefined
    const { code, fn, why } = given ?? {}
    if (given === undefined || Object.keys(given).length !== 3 || typeof code !== 'string' || typeof fn !== 'string' || typeof why !== 'string') throw refusal('invalid', 'a step holds a code, a function and a reason, all text')
    return { code, fn, why }
  })
}

/** What the browser answered to a request for the agent's mode, when it is one of the four; anything else is no answer the page may be given. */
const isAgentMode = (value: unknown): value is AgentMode => typeof value === 'string' && (AGENT_MODES as readonly string[]).includes(value)

export function createHostRuntime (allowed: HostProvides = {}, makeTunnel?: (post: (message: FromIntegration) => void) => HostTunnel, agent = false): HostRuntime {
  const provided = new Map<string, Provided>()
  const waiting = new Map<number, Waiting>()
  /** The calls whose async iterable the page holds, by the browser's id for the call. */
  const heldStreams = new Map<number, Provided>()
  /** The reads in flight of the streams the page opened, by the stream's id. */
  const reads = new Map<number, Waiting>()
  /** Every call this document is answering: a call's lines get the same work whether or not anyone listens, so what the call can time says nothing of that. */
  const inFlight = new Map<number, Lines>()
  const queued: FromIntegration[] = []
  let held: ChannelEnd | undefined
  let nextId = 1

  const post = (message: FromIntegration): void => {
    if (held === undefined) {
      if (queued.length >= MAX_QUEUED) throw refusal('limit', 'too many requests while the browser connects this integration')
      queued.push(message)
      return
    }
    try {
      held.postMessage(message)
    } catch {
      throw refusal('invalid', 'the message is not plain data')
    }
  }

  const tunnel = makeTunnel?.(post)

  const request = async (build: (id: number) => FromIntegration, proof?: true): Promise<unknown> => await new Promise<unknown>((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => {
      waiting.delete(id)
      reject(refusal('timeout', 'the browser did not answer'))
    }, REQUEST_TIMEOUT_MS)
    waiting.set(id, { resolve, reject, timer, ...(proof === undefined ? {} : { proof }) })
    try {
      post(build(id))
    } catch (error) {
      clearTimeout(timer)
      waiting.delete(id)
      reject(error)
    }
  })

  const modeOf = async (): Promise<AgentMode> => {
    const mode = await request((id) => ({ type: 'mode', id }))
    if (!isAgentMode(mode)) throw refusal('unavailable', 'the browser gave no mode')
    return mode
  }

  const reply = (message: Extract<ToIntegration, { type: 'answer' }>): void => {
    const pending = waiting.get(message.id)
    if (pending === undefined) return
    waiting.delete(message.id)
    clearTimeout(pending.timer)
    if (!message.ok) pending.reject(refusal(message.code, 'the browser refused the request', message.platformCode))
    else if (pending.proof === true) pending.resolve({ value: message.value, proven: message.proven === true, ...(message.proven === true && message.block !== undefined ? { block: message.block } : {}) })
    else pending.resolve(message.value)
  }

  const settleRowFetch = (message: Extract<ToIntegration, { type: 'row-fetched' }>): void => {
    const pending = waiting.get(message.id)
    if (pending === undefined) return
    waiting.delete(message.id)
    clearTimeout(pending.timer)
    if (message.ok) pending.resolve({ status: message.status, statusText: message.statusText, headers: message.headers.map(([name, value]) => [name, value]), body: message.body })
    else pending.reject(refusal(message.code, 'the browser refused the request'))
  }

  const sendLatest = (id: number, lines: Lines): void => {
    clearTimeout(lines.timer)
    lines.timer = undefined
    const time = Date.now()
    while (lines.sentAt.length > 0 && time - (lines.sentAt[0] ?? time) >= 1000) lines.sentAt.shift()
    const line = lines.latest
    if (line === undefined) return
    if (lines.sentAt.length >= PROGRESS_LINES_PER_SECOND) {
      lines.timer = setTimeout(() => { sendLatest(id, lines) }, Math.max(0, (lines.sentAt[0] ?? time) + 1000 - time))
      return
    }
    lines.latest = undefined
    lines.sentAt.push(time)
    try {
      post({ type: 'progress', id, detail: line.detail, ...(line.fraction === undefined ? {} : { fraction: line.fraction }) })
    } catch {
      // The queue is full or the port is gone: a line is not worth a failure.
    }
  }

  const endLines = (id: number): void => {
    clearTimeout(inFlight.get(id)?.timer)
    inFlight.delete(id)
  }

  const answerCall = async (message: Extract<ToIntegration, { type: 'call' }>): Promise<void> => {
    inFlight.set(message.id, { sentAt: [], latest: undefined, timer: undefined })
    const target = provided.get(message.code)
    let outcome: FromIntegration
    if (target === undefined || !target.names.includes(message.fn)) {
      outcome = { type: 'reply', id: message.id, ok: false, code: 'unavailable' }
    } else {
      try {
        const result = await target.dispatch(message.id, message.fn, message.depth, message.deadlineAt, message.args, message.proof, message.row, message.partition) as { ok?: unknown, value?: unknown, stream?: unknown, code?: unknown, message?: unknown, proven?: unknown, block?: unknown, words?: unknown, refused?: unknown, limited?: unknown } | null
        if (result?.ok === true && result.stream === true) {
          heldStreams.set(message.id, target)
          outcome = { type: 'reply', id: message.id, ok: true, stream: true }
        } else if (result?.ok === true) {
          // What the function said of its answer travels beside the value; the main world is the page's, so the mark is read again here.
          outcome = { type: 'reply', id: message.id, ok: true, value: result.value, ...(result.proven === true ? { proven: true as const, ...(isProvenBlock(result.block) ? { block: result.block } : {}) } : {}) }
        } else {
          const detail = failureDetailOf(result?.message)
          const code = replyCodeOf(result?.code)
          const words = code === 'unavailable' && typeof result?.words === 'string' && result.words.length <= MAX_FAILURE_DETAIL ? result.words : undefined
          outcome = result?.refused === true
            ? { type: 'reply', id: message.id, ok: false, code: 'invalid', refused: true, ...(detail === undefined ? {} : { detail }) }
            : result?.limited === true
              ? { type: 'reply', id: message.id, ok: false, code: 'limit', limited: true, ...(detail === undefined ? {} : { detail }) }
              : { type: 'reply', id: message.id, ok: false, code, ...(detail === undefined ? {} : { detail }), ...(words === undefined ? {} : { words }) }
        }
      } catch {
        outcome = { type: 'reply', id: message.id, ok: false, code: 'unavailable' }
      }
    }
    endLines(message.id)
    try {
      post(outcome)
    } catch {
      // A value the channel cannot carry (a function inside it) is a failure of the function, not of the channel.
      heldStreams.delete(message.id)
      try { post({ type: 'reply', id: message.id, ok: false, code: 'unavailable' }) } catch { /* the port is gone */ }
    }
  }

  /** Reads the next item of the stream call `id` returned and posts it as a `step`; a stream that ends or fails is let go. */
  const answerPull = async (id: number): Promise<void> => {
    const target = heldStreams.get(id)
    let outcome: FromIntegration
    if (target === undefined) {
      outcome = { type: 'step', id, ok: false, code: 'closed' }
    } else {
      try {
        const result = await target.pull(id) as { ok?: unknown, done?: unknown, value?: unknown, code?: unknown, refused?: unknown, limited?: unknown } | null
        if (result?.ok === true) {
          outcome = { type: 'step', id, ok: true, done: result.done === true, value: result.value }
          if (result.done === true) heldStreams.delete(id)
        } else {
          outcome = result?.refused === true ? { type: 'step', id, ok: false, code: 'invalid', refused: true } : result?.limited === true ? { type: 'step', id, ok: false, code: 'limit', limited: true } : { type: 'step', id, ok: false, code: replyCodeOf(result?.code) }
          heldStreams.delete(id)
        }
      } catch {
        // A step the bridge could not carry (a function inside it) ends the stream: the page's iterator is given back.
        heldStreams.delete(id)
        target.abort(id)
        outcome = { type: 'step', id, ok: false, code: 'unavailable' }
      }
    }
    try {
      post(outcome)
    } catch {
      // An item the channel cannot carry ends the stream: the page's iterator is given back.
      heldStreams.delete(id)
      target?.abort(id)
      try { post({ type: 'step', id, ok: false, code: 'unavailable' }) } catch { /* the port is gone */ }
    }
  }

  const settleRead = (message: Extract<ToIntegration, { type: 'step' }>): void => {
    const read = reads.get(message.id)
    if (read === undefined) return
    reads.delete(message.id)
    clearTimeout(read.timer)
    if (message.ok) read.resolve({ done: message.done, value: message.value })
    else read.reject(refusal(message.code, 'the browser refused the request', message.platformCode))
  }

  const receive = (event: { readonly data: unknown, readonly ports?: readonly unknown[] }): void => {
    // The channel carries plain data: a message that brings a port is dropped, and the port closed.
    if (event.ports !== undefined && event.ports.length > 0) {
      for (const extra of event.ports) {
        try { (extra as { close?: () => void }).close?.() } catch { /* already closed */ }
      }
      return
    }
    const parsed = parseToIntegration(event.data)
    if (!parsed.ok) return
    const { message } = parsed
    switch (message.type) {
      case 'call': void answerCall(message); return
      case 'cancel':
        endLines(message.id)
        heldStreams.delete(message.id)
        for (const target of provided.values()) target.abort(message.id)
        return
      case 'pull': void answerPull(message.id); return
      case 'forget':
        try { forgetting?.(Object.freeze([...message.partitions])) } catch { /* a handler that throws is not the browser's to hear of */ }
        return
      case 'step': settleRead(message); return
      case 'answer': reply(message); return
      case 'row-fetched': settleRowFetch(message); return
      case 'tunnel-open':
        if (tunnel !== undefined) { tunnel.open(message); return }
        // A host that is not a tunnel's has nothing to open a stream with.
        try { post({ type: 'tunnel-opened', id: message.id, ok: false }) } catch { /* the port is gone */ }
    }
  }

  let forgetting: ((partitions: readonly string[]) => void) | undefined
  const bridge: HostBridge = {
    onForget: (handler) => {
      if (typeof handler !== 'function') throw refusal('invalid', 'onForget takes a function')
      if (forgetting !== undefined) throw refusal('invalid', 'onForget was called already')
      forgetting = handler
    },
    provide: (code, names, dispatch, abort, pull) => {
      if (typeof code !== 'string' || code.length === 0 || code.length > MAX_CODE_LENGTH) throw refusal('invalid', 'provide takes a standard code')
      if (!isStandardCode(code)) throw refusal('invalid', 'provide takes a standard code')
      if (!Array.isArray(names) || names.length === 0 || names.length > MAX_FUNCTIONS || !names.every((name) => typeof name === 'string')) throw refusal('invalid', 'provide takes between one and 64 functions')
      if (typeof dispatch !== 'function' || typeof abort !== 'function' || typeof pull !== 'function') throw refusal('invalid', 'provide takes an object of functions')
      if (!Object.hasOwn(allowed, code)) throw refusal('invalid', `${code} is not a code this integration provides`)
      const defined = allowed[code]!
      const unknown = names.find((name) => !defined.includes(name))
      if (unknown !== undefined) throw refusal('invalid', `${unknown} is not a function this integration provides for ${code}`)
      if (provided.has(code)) throw refusal('invalid', `${code} was provided already`)
      // The browser is told which functions the implementation leaves out, before it hears the code provided: it answers the groups the page gave whole, leaves the others to the next provider, and refuses the code when the page gave part of a group.
      const lacking = defined.filter((name) => !names.includes(name))
      if (lacking.length > 0) { try { post({ type: 'lacks', code, missing: lacking }) } catch { /* the browser hears of the code provided, and judges it whole */ } }
      provided.set(code, { names: Object.freeze([...names]), dispatch, abort, pull })
      post({ type: 'ready', provides: [...provided.keys()] })
    },
    use: async (codes, groups) => await request((id) => groups === undefined ? { type: 'use', id, codes: [...codes] } : { type: 'use', id, codes: [...codes], groups: [...groups] }) as ReadonlyArray<HostCodeSpec | null>,
    callCode: async (code, fn, args, serving, proof) => {
      if (proof !== undefined && !isProofAsk(proof)) throw refusal('invalid', 'proof is with or only')
      return await request((id) => ({ type: 'call-code', id, code, fn, args: [...args], ...(serving === undefined ? {} : { serving }), ...(proof === undefined ? {} : { proof }) }), proof === undefined ? undefined : true)
    },
    callStream: (code, fn, args, serving) => {
      const id = nextId++
      let over = false
      let failure: unknown
      try {
        post(serving === undefined ? { type: 'call-code', id, code, fn, args: [...args], stream: true } : { type: 'call-code', id, code, fn, args: [...args], serving, stream: true })
      } catch (error) {
        failure = error
      }
      return {
        next: async () => {
          if (failure !== undefined) throw failure
          if (over) return { done: true, value: undefined }
          return await new Promise<{ done: boolean, value: unknown }>((resolve, reject) => {
            if (reads.has(id)) {
              reject(refusal('invalid', 'a stream is read one item at a time'))
              return
            }
            const timer = setTimeout(() => {
              reads.delete(id)
              over = true
              reject(refusal('timeout', 'the browser did not answer'))
            }, STREAM_READ_TIMEOUT_MS)
            reads.set(id, { timer, resolve: (step) => { const read = step as { done: boolean, value: unknown }; over = read.done; resolve(read) }, reject: (error) => { over = true; reject(error) } })
            try {
              post({ type: 'pull', id })
            } catch (error) {
              clearTimeout(timer)
              reads.delete(id)
              over = true
              reject(error)
            }
          })
        },
        cancel: () => {
          if (over) return
          over = true
          const read = reads.get(id)
          if (read !== undefined) {
            reads.delete(id)
            clearTimeout(read.timer)
            read.reject(refusal('closed', 'the stream was cancelled'))
          }
          try { post({ type: 'cancel', id }) } catch { /* the port is gone, and the stream with it */ }
        }
      }
    },
    progress: (id, detail, fraction) => {
      try {
        const lines = inFlight.get(id)
        if (lines === undefined) return
        const line = lineOf(detail, MAX_STEP_DETAIL)
        if (line === undefined) return
        const fractionKept = fractionOf(fraction)
        lines.latest = { detail: line, ...(fractionKept === undefined ? {} : { fraction: fractionKept }) }
        sendLatest(id, lines)
      } catch {
        // Whatever the page handed over, a line never fails the call.
      }
    },
    condition: (id, words) => {
      try {
        if (typeof id !== 'string' || id.length > MAX_CONDITION_ID_CHARS) return
        if (words === undefined) post({ type: 'condition', id })
        else post({ type: 'condition', id, words: conditionWordsOf(words) ?? '' })
      } catch {
        // The queue is full or the port is gone: a report is not worth a failure.
      }
    },
    rowFetch: async (serving, path, init) => {
      const given = typeof init === 'object' && init !== null ? init as { method?: unknown, headers?: unknown } : {}
      const headers = typeof given.headers === 'object' && given.headers !== null && !Array.isArray(given.headers) ? Object.fromEntries(Object.entries(given.headers).filter((pair): pair is [string, string] => typeof pair[1] === 'string')) : undefined
      if (typeof serving !== 'number' || !inFlight.has(serving)) throw refusal('closed', 'the call this read is made inside is over')
      if (typeof path !== 'string' || (given.method !== undefined && given.method !== 'GET' && given.method !== 'HEAD')) throw refusal('invalid', 'a row is read at a path with GET or HEAD')
      return await request((id) => ({ type: 'row-fetch', id, serving, path, ...(given.method === undefined ? {} : { method: given.method as 'GET' | 'HEAD' }), ...(headers === undefined ? {} : { headers }) }))
    },
    // The members an AI agent's host has and no other: the browser checks the plan again, and refuses either request from any other host.
    ...(agent ? { plan: async (steps: readonly AgentPlanStep[]) => { await request((id) => ({ type: 'plan', id, steps: planOf(steps) })) }, mode: modeOf } : {})
  }

  return {
    bridge,
    tunnel: tunnel?.bridge,
    accept: (port) => {
      if (held !== undefined) {
        port.close()
        return false
      }
      held = port
      port.onmessage = receive
      port.start()
      for (const message of queued.splice(0)) {
        try { port.postMessage(message) } catch { /* its request ends at the timeout */ }
      }
      return true
    },
    provided: () => new Map([...provided].map(([code, entry]) => [code, entry.names])),
    backgroundEnded: (failure) => {
      try {
        post(failure === undefined ? { type: 'background-ended' } : { type: 'background-ended', failure: replyCodeOf(failure) })
      } catch {
        // The queue is full or the port is gone; the next ending is told again.
      }
    }
  }
}
