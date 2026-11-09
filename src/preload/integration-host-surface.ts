// What `window.orivonIntegration` is made of, with no Electron in it: which document the preload is declared to run in, and the
// isolated-world half of the host's channel. Everything the page can call is a closure over state that stays in the isolated
// world (T17); nothing here keeps a reference the page could reach. The page-facing half is integration-host-world.ts.
import { USE_LIMITS } from '../contracts/index.js'
import type { OrivonErrorCode } from '../contracts/errors.js'
import { isStandardCode, parseToIntegration, replyCodeOf } from '../integrations/host-protocol.js'
import type { FromIntegration, ToIntegration } from '../integrations/host-protocol.js'
import { PROGRESS_LINES_PER_SECOND } from '../integrations/progress-line.js'
import { MAX_STEP_DETAIL, fractionOf, lineOf } from '../protocols/resolution/progress.js'
import { toOrivonError } from './orivon-error.js'
import type { HostTunnel, HostTunnelBridge } from './integration-host-tunnel.js'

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

const refusal = (code: OrivonErrorCode, message: string): ReturnType<typeof toOrivonError> => toOrivonError(code, { message })

/** What a function of a provided code is run through, in the main world: the answer or the code it threw. */
export type HostDispatch = (id: number, fn: string, depth: number, deadlineAt: number, args: readonly unknown[]) => Promise<unknown>

/** What `use` answers for one code: its name and the functions of the groups the integration was granted. */
export interface HostCodeSpec {
  readonly code: string
  readonly functions: readonly string[]
}

/** The closures the main-world installer is handed. Every one throws or rejects with a plain object, which survives the bridge. */
export interface HostBridge {
  readonly provide: (code: string, names: readonly string[], dispatch: HostDispatch, abort: (id: number) => void) => void
  readonly use: (codes: readonly string[], groups: readonly string[] | undefined) => Promise<ReadonlyArray<HostCodeSpec | null>>
  readonly callCode: (code: string, fn: string, args: readonly unknown[], serving: number | undefined) => Promise<unknown>
  /**
   * Says what the call `id`, which this document is answering, is doing now. Whatever it is given: it never throws, and sends nothing for a call the browser did
   * not ask the lines of, a call that ended and text that is empty once cleaned. The text is cut to a hundred characters and cleaned; a fraction that is not
   * a number from 0 to 1 is left out; at most `PROGRESS_LINES_PER_SECOND` lines go in a second, and a line held back for that is replaced by the next.
   */
  readonly progress: (id: number, detail: unknown, fraction?: unknown) => void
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
}

/**
 * The runtime of one host document. The page can provide only the codes its declaration provides, once each, and exactly the
 * functions `allowed` lists for the code, and cannot reach the channel: calls the browser sends are
 * run in the main world through the dispatcher `provide` handed over, and the answer goes back as a reply. A request made before
 * the port arrives is held and sent when it does. A tunnel host is given `makeTunnel`, which is handed the runtime's way to post.
 */
export function createHostRuntime (allowed: HostProvides = {}, makeTunnel?: (post: (message: FromIntegration) => void) => HostTunnel): HostRuntime {
  const provided = new Map<string, Provided>()
  const waiting = new Map<number, Waiting>()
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

  const request = async (build: (id: number) => FromIntegration): Promise<unknown> => await new Promise<unknown>((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => {
      waiting.delete(id)
      reject(refusal('timeout', 'the browser did not answer'))
    }, REQUEST_TIMEOUT_MS)
    waiting.set(id, { resolve, reject, timer })
    try {
      post(build(id))
    } catch (error) {
      clearTimeout(timer)
      waiting.delete(id)
      reject(error)
    }
  })

  const reply = (message: Extract<ToIntegration, { type: 'answer' }>): void => {
    const pending = waiting.get(message.id)
    if (pending === undefined) return
    waiting.delete(message.id)
    clearTimeout(pending.timer)
    if (message.ok) pending.resolve(message.value)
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
        const result = await target.dispatch(message.id, message.fn, message.depth, message.deadlineAt, message.args) as { ok?: unknown, value?: unknown, code?: unknown } | null
        outcome = result?.ok === true
          ? { type: 'reply', id: message.id, ok: true, value: result.value }
          : { type: 'reply', id: message.id, ok: false, code: replyCodeOf(result?.code) }
      } catch {
        outcome = { type: 'reply', id: message.id, ok: false, code: 'unavailable' }
      }
    }
    endLines(message.id)
    try {
      post(outcome)
    } catch {
      // A value the channel cannot carry (a function inside it) is a failure of the function, not of the channel.
      try { post({ type: 'reply', id: message.id, ok: false, code: 'unavailable' }) } catch { /* the port is gone */ }
    }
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
      case 'cancel': endLines(message.id); for (const target of provided.values()) target.abort(message.id); return
      case 'answer': reply(message); return
      case 'tunnel-open':
        if (tunnel !== undefined) { tunnel.open(message); return }
        // A host that is not a tunnel's has nothing to open a stream with.
        try { post({ type: 'tunnel-opened', id: message.id, ok: false }) } catch { /* the port is gone */ }
    }
  }

  const bridge: HostBridge = {
    provide: (code, names, dispatch, abort) => {
      if (typeof code !== 'string' || code.length === 0 || code.length > MAX_CODE_LENGTH) throw refusal('invalid', 'provide takes a standard code')
      if (!isStandardCode(code)) throw refusal('invalid', 'provide takes a standard code')
      if (!Array.isArray(names) || names.length === 0 || names.length > MAX_FUNCTIONS || !names.every((name) => typeof name === 'string')) throw refusal('invalid', 'provide takes between one and 64 functions')
      if (typeof dispatch !== 'function' || typeof abort !== 'function') throw refusal('invalid', 'provide takes an object of functions')
      if (!Object.hasOwn(allowed, code)) throw refusal('invalid', `${code} is not a code this integration provides`)
      const defined = allowed[code]!
      const unknown = names.find((name) => !defined.includes(name))
      if (unknown !== undefined) throw refusal('invalid', `${unknown} is not a function this integration provides for ${code}`)
      const lacking = defined.filter((name) => !names.includes(name))
      if (lacking.length > 0) {
        // The browser is told which functions, so that the person is told which node answers in its place; the page is refused all the same.
        try { post({ type: 'lacks', code, missing: lacking }) } catch { /* the browser is told nothing, and the page is refused */ }
        throw refusal('invalid', `${lacking[0] as string} is a function of ${code} that the implementation lacks`)
      }
      if (provided.has(code)) throw refusal('invalid', `${code} was provided already`)
      provided.set(code, { names: Object.freeze([...names]), dispatch, abort })
      post({ type: 'ready', provides: [...provided.keys()] })
    },
    use: async (codes, groups) => await request((id) => groups === undefined ? { type: 'use', id, codes: [...codes] } : { type: 'use', id, codes: [...codes], groups: [...groups] }) as ReadonlyArray<HostCodeSpec | null>,
    callCode: async (code, fn, args, serving) => await request((id) => serving === undefined ? { type: 'call-code', id, code, fn, args: [...args] } : { type: 'call-code', id, code, fn, args: [...args], serving }),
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
    }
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
