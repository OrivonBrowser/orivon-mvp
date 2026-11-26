// The host document's half of a component: owns the Worker the component runs in, queues calls so one is in flight at a time,
// stops a Worker whose call outlives its deadline, answers the component's own calls of the browser, and, for a component that
// holds the network, its sockets. See README.md's Design notes for why a second entry is never allowed and what a stopped Worker costs.

import type { OrivonUse } from '../../contracts/standards.js'
import type { NetSession } from './integration-component-net.js'
import { isComponentFailure } from './integration-component-protocol.js'
import type { ComponentCallContext, ComponentFailure, ComponentOutcome, ComponentStart, FromComponent, ToComponent } from './integration-component-protocol.js'
import { ValueError, fromTable, toTable } from './integration-value.js'

/** The slice of a `Worker` this file uses. */
export interface ComponentWorker {
  postMessage: (message: ToComponent) => void
  terminate: () => void
  onmessage: ((event: { readonly data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onmessageerror: ((event: unknown) => void) | null
}

/** The part of the call a function of a provided code is handed (`IntegrationCallContext`). */
export interface ProvidedCallContext {
  readonly depth: number
  /** When the call must end, as a time in milliseconds; `Infinity` for a call that has no deadline, which no timer here ends. */
  readonly deadlineAt: number
  readonly signal: AbortSignal
  readonly use: OrivonUse
  readonly progress: (detail: string, fraction?: number) => void
}

export interface ComponentHostDeps {
  /** Starts a Worker that runs the runtime of integration-component.ts. */
  readonly createWorker: () => ComponentWorker
  readonly start: Omit<ComponentStart, 'type' | 'role' | 'egress' | 'offline'>
  /** The Worker serves a run before any grant exists: it is told so, and the document, holding no network for it, refuses every socket it opens. */
  readonly offline?: boolean
  /**
   * Whether the component's type holds its network now, asked of the browser at each Worker start and never remembered, so a Worker
   * started after the grant was taken back has no sockets. Absent, no Worker has any.
   */
  readonly egress?: () => Promise<boolean>
  /** Makes the session that answers one Worker's sockets, given only to a Worker started with the network; closed when that Worker ends. */
  readonly net?: () => NetSession
  /** `orivon.use` on the integration's own behalf. */
  readonly use: OrivonUse
  readonly now?: () => number
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (timer: unknown) => void
}

export interface ComponentHost {
  /** One function of a provided code. Rejects with an error whose `code` is the failure the component returned, or `'unavailable'`. */
  call: (code: string, fn: string, args: readonly unknown[], context: ProvidedCallContext) => Promise<unknown>
  /** Ends the Worker for good; every call waiting rejects. */
  close: () => void
  background: {
    /** Starts the second instance and resolves whether the component has something to run there; a component without it is stopped again. */
    start: () => Promise<boolean>
    stop: () => void
    /** Called once when the background instance ends by itself, with the failure it ended in. */
    onEnded: (listener: (failure: ComponentFailure | undefined) => void) => void
  }
}

interface Pending {
  readonly id: number
  readonly code: string
  readonly fn: string
  readonly args: readonly unknown[]
  readonly context: ProvidedCallContext
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  /** The timer that ends the call at its deadline; none for a call that has no deadline. */
  timer: unknown
  /** Stops listening for the asker to leave, which ends a call that has no deadline. */
  release: (() => void) | undefined
}

interface Instance {
  readonly worker: ComponentWorker
  readonly ready: Promise<void>
  alive: boolean
  /** Whether the Worker has said it is ready; until then a call's deadline does not stop it. */
  started: boolean
  /** Whether the component exports something to run between calls; known once it is ready. */
  hasBackground: boolean
  /** The sockets of a Worker started with the network. */
  net: NetSession | undefined
}

/** An OrivonError code mapped to the nearest failure the component can be told; anything else is `unavailable`. */
function failureFor (error: unknown): ComponentFailure {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return isComponentFailure(code) ? code : 'unavailable'
}

/** How long a Worker may take to compile and instantiate before it is stopped, whatever the calls waiting. */
const START_MS = 30_000

/** What a component is told remains of a call that has no deadline: the largest whole number of milliseconds JavaScript holds exactly, which no call spends. */
export const UNBOUNDED_REMAINING_MS = Number.MAX_SAFE_INTEGER

const failed = (code: ComponentFailure, message: string): Error => Object.assign(new Error(message), { code })

/** Milliseconds until `deadlineAt`, never negative; the browser's infinite deadline, which a call with no deadline has, leaves no end to wait for. */
const remainingTo = (deadlineAt: number, at: number): number => Number.isFinite(deadlineAt) ? Math.max(0, deadlineAt - at) : UNBOUNDED_REMAINING_MS

export function createComponentHost (deps: ComponentHostDeps): ComponentHost {
  const now = deps.now ?? Date.now
  const setTimer = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms))
  const clearTimer = deps.clearTimer ?? ((timer) => { clearTimeout(timer as ReturnType<typeof setTimeout>) })
  const queue: Pending[] = []
  let nextId = 0
  let current: Pending | undefined
  let instance: Instance | undefined
  let closed = false
  let background: Instance | undefined
  let backgroundEnded: Array<(failure: ComponentFailure | undefined) => void> = []

  /** Answers one `uses.call` of a component; `serving` names the inbound call it makes the request for. */
  const answerUse = async (message: Extract<FromComponent, { type: 'component-uses' }>, serving: Pending | undefined): Promise<ComponentOutcome> => {
    try {
      if (message.serving !== undefined && message.serving !== serving?.id) return { ok: false, failure: 'invalid' }
      if (typeof message.code !== 'string' || typeof message.function !== 'string' || !Array.isArray(message.args)) return { ok: false, failure: 'invalid' }
      const args = message.args.map(fromTable)
      const handle = await (message.serving === undefined ? deps.use : (serving as Pending).context.use)(message.code as never)
      const fn = handle === null ? undefined : (handle as unknown as Record<string, unknown>)[message.function]
      if (typeof fn !== 'function') return { ok: false, failure: handle === null ? 'unavailable' : 'invalid' }
      return { ok: true, value: toTable(await (fn as (...rest: unknown[]) => Promise<unknown>)(...args)) }
    } catch (error) {
      return { ok: false, failure: error instanceof ValueError ? 'invalid' : failureFor(error) }
    }
  }

  /** Ends an instance for good: its Worker is stopped and every socket it held is closed. */
  const stop = (instance: Instance): void => {
    instance.alive = false
    instance.net?.close()
    try { instance.worker.terminate() } catch { /* already stopped */ }
  }

  const open = (role: ComponentStart['role'], serving: () => Pending | undefined, onGone: (instance: Instance, failure: ComponentFailure | undefined) => void): Instance => {
    const worker = deps.createWorker()
    let settle!: { resolve: () => void, reject: (error: Error) => void }
    const ready = new Promise<void>((resolve, reject) => { settle = { resolve, reject } })
    ready.catch(() => {})
    const made: Instance = { worker, ready, alive: true, started: false, hasBackground: false, net: undefined }
    const startTimer = setTimer(() => { gone('the component did not start in time', undefined) }, START_MS)
    const gone = (reason: string, failure: ComponentFailure | undefined): void => {
      if (!made.alive) return
      stop(made)
      clearTimer(startTimer)
      if (!made.started) console.warn(`[orivon] the component did not start: ${reason}`)
      settle.reject(failed('unavailable', reason))
      onGone(made, failure)
    }
    worker.onmessage = (event) => {
      if (!made.alive) return
      const message = event.data as FromComponent
      if (typeof message !== 'object' || message === null) return
      if (message.type === 'component-ready') { made.hasBackground = message.background; made.started = true; clearTimer(startTimer); settle.resolve() }
      else if (message.type === 'component-failed') gone(String(message.reason), undefined)
      else if (message.type === 'component-result') finish(made, message)
      else if (message.type === 'component-background-ended') gone('the background run ended', message.failure)
      else if (message.type === 'component-net') {
        const asked = message.id
        const answered = made.net === undefined ? Promise.resolve({ ok: false as const, code: 'denied' }) : made.net.handle(message.request)
        void answered.then((outcome) => {
          if (made.alive) worker.postMessage({ type: 'component-net-reply', id: asked, outcome })
        })
      } else if (message.type === 'component-progress') {
        // Only the call the Worker is serving now has a screen to be shown on; a line for another call, or one that comes after the call ended, is dropped.
        const held = role === 'provider' ? serving() : undefined
        if (held !== undefined && message.serving === held.id && typeof message.detail === 'string') {
          try { held.context.progress(message.detail, typeof message.fraction === 'number' ? message.fraction : undefined) } catch { /* a line never fails the call */ }
        }
      } else if (message.type === 'component-uses') {
        void answerUse(message, role === 'provider' ? serving() : undefined).then((outcome) => {
          if (made.alive) worker.postMessage({ type: 'component-uses-reply', id: message.id, outcome })
        })
      }
    }
    worker.onerror = () => { gone('the component\'s Worker failed', undefined) }
    worker.onmessageerror = () => { gone('the component sent a message that could not be read', undefined) }
    const begin = async (): Promise<void> => {
      const holds = deps.net !== undefined && deps.egress !== undefined && await deps.egress().catch(() => false)
      if (!made.alive) return
      if (holds) made.net = deps.net?.()
      worker.postMessage({ type: 'integration-component', role, ...deps.start, egress: holds, ...(deps.offline === true && !holds ? { offline: true } : {}) })
    }
    begin().catch((error: unknown) => { gone(String((error as Error)?.message ?? error), undefined) })
    return made
  }

  const drop = (pending: Pending): void => {
    if (pending.timer !== undefined) clearTimer(pending.timer)
    pending.release?.()
  }

  const settleCurrent = (run: (pending: Pending) => void): void => {
    const pending = current
    current = undefined
    if (pending === undefined) return
    drop(pending)
    run(pending)
    queueMicrotask(drain)
  }

  const finish = (from: Instance, message: Extract<FromComponent, { type: 'component-result' }>): void => {
    if (from !== instance || current?.id !== message.id) return
    settleCurrent((pending) => {
      const { outcome } = message
      if (outcome.ok) {
        try { pending.resolve(fromTable(outcome.value)) } catch (error) { pending.reject(failed('invalid', String((error as Error).message))) }
      } else {
        pending.reject(failed(isComponentFailure(outcome.failure) ? outcome.failure : 'unavailable', 'the component returned a failure'))
      }
    })
  }

  /** The Worker is stopped: every call that ran in it is over, and the next call starts a fresh one. */
  const lose = (code: ComponentFailure, message: string): void => {
    const lost = instance
    instance = undefined
    if (lost?.alive === true) stop(lost)
    settleCurrent((pending) => { pending.reject(failed(code, message)) })
  }

  /** A call ends before its answer: its Worker is stopped when it runs one, and it is dropped from the queue when it waits for one. */
  const ended = (pending: Pending, code: ComponentFailure, why: string): void => {
    if (current === pending && instance?.started === false) { settleCurrent((p) => { p.reject(failed(code, `${why} while the component started`)) }); return }
    if (current === pending) { lose(code, why); return }
    const at = queue.indexOf(pending)
    if (at >= 0) { queue.splice(at, 1); drop(pending); pending.reject(failed(code, `${why} while waiting`)) }
  }

  const overran = (pending: Pending): void => { ended(pending, 'timeout', 'the call outlived its deadline') }

  const drain = (): void => {
    if (current !== undefined || closed) return
    const pending = queue.shift()
    if (pending === undefined) return
    if (pending.context.signal.aborted) { drop(pending); pending.reject(failed('unavailable', 'the asker left')); queueMicrotask(drain); return }
    current = pending
    instance ??= open('provider', () => current, (gone) => { if (instance === gone) lose('unavailable', 'the component stopped') })
    const running = instance
    running.ready.then(() => {
      if (current !== pending || instance !== running) return
      const remainingMs = remainingTo(pending.context.deadlineAt, now())
      const context: ComponentCallContext = { id: pending.id, depth: pending.context.depth, remainingMs }
      try {
        running.worker.postMessage({ type: 'component-call', id: pending.id, code: pending.code, function: pending.fn, args: pending.args.map(toTable), context })
      } catch (error) {
        settleCurrent((p) => { p.reject(failed('invalid', String((error as Error).message))) })
      }
    }, (error: Error) => {
      if (current === pending) settleCurrent((p) => { p.reject(failed('unavailable', error.message)) })
    })
  }

  return {
    call: async (code, fn, args, context) => await new Promise<unknown>((resolve, reject) => {
      if (closed) { reject(failed('unavailable', 'the host is closed')); return }
      nextId += 1
      const pending: Pending = { id: nextId, code, fn, args, context, resolve, reject, timer: undefined, release: undefined }
      if (Number.isFinite(context.deadlineAt)) {
        pending.timer = setTimer(() => { overran(pending) }, Math.max(0, context.deadlineAt - now()))
      } else {
        // No timer ends this call, so the asker leaving does: a component cannot be told to stop, only stopped.
        if (context.signal.aborted) { reject(failed('unavailable', 'the asker left')); return }
        const left = (): void => { ended(pending, 'unavailable', 'the asker left') }
        context.signal.addEventListener('abort', left, { once: true })
        pending.release = () => { context.signal.removeEventListener('abort', left) }
      }
      queue.push(pending)
      drain()
    }),
    close: () => {
      closed = true
      lose('unavailable', 'the host is closed')
      for (const pending of queue.splice(0)) { drop(pending); pending.reject(failed('unavailable', 'the host is closed')) }
      if (background !== undefined) stop(background)
      background = undefined
    },
    background: {
      start: async () => {
        if (closed || background?.alive === true) return background?.alive === true
        const made = open('background', () => undefined, (gone, failure) => {
          if (background !== gone) return
          background = undefined
          for (const listener of backgroundEnded) listener(failure)
        })
        background = made
        const ready = await made.ready.then(() => made.hasBackground, () => false)
        if (!ready && background === made) { stop(made); background = undefined }
        return ready
      },
      stop: () => {
        const stopped = background
        background = undefined
        if (stopped?.alive === true) stop(stopped)
      },
      onEnded: (listener) => { backgroundEnded = [...backgroundEnded, listener] }
    }
  }
}
