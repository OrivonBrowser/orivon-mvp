// The sessions of `LanguageModel`, the web's Prompt API over `LLM_0_1`, in the isolated world: the conversation each session holds, the quota it
// counts against, and the calls to `respond` it makes through the same `use.request`, `use.call` and `use.stream` that `orivon.use` makes. The page-facing
// objects are built in the main world (./language-model.ts) and hold only the id of a session; nothing here is handed to the page.
//
// It adds nothing `orivon.use` would not tell a site. Before a grant `availability()` is one constant whatever the person has connected, `create()`
// asks the question only on a click and only through the browser's own request, and what a refusal says is what `orivon.use` says.

import type { StreamSource } from './main-world-code-stream.js'
import { BUDGET_WORDS, failure, wireErrorOf } from './language-model-errors.js'
import { CALL_BYTES, bytesOf, respondRequest, tokensOf } from './language-model-usage.js'
import type { LanguageModelCore, Reply, SessionView, TurnHandle, TurnStep, WireAvailability, WireMessage, WireOptions } from './language-model-wire.js'

const CODE = 'LLM_0_1'
/** `instructions` is bounded by the standard; a longer system prompt is a quota the model cannot take. */
const MAX_SYSTEM_CHARS = 65_536
const MAX_MESSAGES = 1_000

/** What the report counts: sessions made, prompts by how they ended, and a session refused because the person said no or no click had come. */
export type PromptCount = 'session' | 'answered' | 'quota' | 'budget' | 'failed' | 'aborted' | 'declined' | 'needs-click'

/** What the core reaches the browser through. */
export interface CoreEnv {
  /** One `use.request` for `LLM_0_1`'s `respond` group; with `ask` false it opens no question. */
  readonly request: (ask: boolean) => Promise<unknown>
  readonly call: (fn: string, args: readonly unknown[]) => Promise<unknown>
  readonly stream: (request: Record<string, unknown>) => StreamSource
  /** Whether the page has a click or key press to spend, read where the page cannot change it. */
  readonly activated: () => boolean
  readonly count: (event: PromptCount) => void
}

interface ModelEntry { readonly id: string, readonly contextTokens: number, readonly images: boolean }

interface Session {
  readonly model: ModelEntry
  readonly system: string | undefined
  readonly pinned: number
  history: readonly WireMessage[]
  destroyed: boolean
  /** Settles when the turn or append queued last has ended: the next one waits on it. It never rejects. */
  tail: Promise<void>
  readonly active: Set<() => void>
}

const NEEDS_CLICK = 'Creating a session needs a click or key press in the page.'
const NOT_ALLOWED = 'The AI model is not allowed for this site.'
const DESTROYED = 'The session was destroyed.'
const ABORTED = 'The prompt was aborted.'
const UNMEETABLE = { input: 'This input type is not supported.', output: 'This output type is not supported.', tools: 'Tools are not supported.' }

const ok = <T>(value: T): Reply<T> => ({ ok: true, value })
const quota = (requested: number, limit: number): Reply<never> => ({ ok: false, error: { name: 'QuotaExceededError', message: 'The input is larger than the session can take.', requested, quota: limit } })
const hasImage = (messages: readonly WireMessage[]): boolean => messages.some((message) => message.parts.some((part) => part.type === 'image'))

function deferred<T> (): { promise: Promise<T>, resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

/** Why a set of options can never be met, whatever the person has connected, or null. */
function unmeetable (options: WireOptions): string | null {
  if (options.inputs.some((type) => type !== 'text' && type !== 'image')) return UNMEETABLE.input
  if (options.outputs.some((type) => type !== 'text')) return UNMEETABLE.output
  return options.tools > 0 ? UNMEETABLE.tools : null
}

/** The entries `models()` answered that carry what a session needs, in the order answered. */
function readModels (value: unknown): ModelEntry[] {
  if (!Array.isArray(value)) return []
  const entries: ModelEntry[] = []
  for (const item of value as unknown[]) {
    const { id, contextTokens, images } = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>
    if (typeof id === 'string' && typeof contextTokens === 'number' && contextTokens > 0) entries.push({ id, contextTokens, images: images === true })
  }
  return entries
}

/** The first model in the order the browser listed that can take the input. */
const chooseModel = (models: readonly ModelEntry[], images: boolean): ModelEntry | undefined => models.find((model) => model.images || !images)

function holdsGroup (answer: unknown): boolean {
  const spec = Array.isArray(answer) ? answer[0] as unknown : null
  const { code, functions } = (typeof spec === 'object' && spec !== null ? spec : {}) as { code?: unknown, functions?: unknown }
  return code === CODE && Array.isArray(functions) && functions.includes('models') && functions.includes('respond')
}

/** Whether `messages` after `kept` fit the session: in tokens, in bytes of one call and in the count of messages. */
function fits (system: string | undefined, all: readonly WireMessage[], limit: number): boolean {
  return (system?.length ?? 0) <= MAX_SYSTEM_CHARS && all.length <= MAX_MESSAGES && tokensOf(system, all) <= limit && bytesOf(system, all) <= CALL_BYTES
}

/**
 * Makes room for `added` the way the specification says: the oldest turns after the initial prompts go, in pairs, until the conversation fits.
 * When it cannot fit even then, nothing is removed and the answer is the quota error.
 */
function makeRoom (session: Session, added: readonly WireMessage[]): Reply<readonly WireMessage[]> {
  const limit = session.model.contextTokens
  const kept = [...session.history]
  while (!fits(session.system, [...kept, ...added], limit) && kept.length > session.pinned) {
    kept.splice(session.pinned, 1)
    while (kept[session.pinned]?.role === 'assistant') kept.splice(session.pinned, 1)
  }
  if (fits(session.system, [...kept, ...added], limit)) return ok(kept)
  return quota(tokensOf(session.system, [...session.history, ...added]), limit)
}

function outcomeOf (error: { readonly name: string, readonly message: string }): PromptCount {
  if (error.name === 'QuotaExceededError') return 'quota'
  if (error.name === 'AbortError') return 'aborted'
  return error.message === BUDGET_WORDS ? 'budget' : 'failed'
}

export function createLanguageModelCore (env: CoreEnv): LanguageModelCore {
  const sessions = new Map<number, Session>()
  let lastId = 0

  async function granted (ask: boolean): Promise<Reply<boolean>> {
    try {
      return ok(holdsGroup(await env.request(ask)))
    } catch (error) {
      return { ok: false, error: wireErrorOf(error) }
    }
  }

  async function listModels (): Promise<Reply<ModelEntry[]>> {
    try {
      return ok(readModels(await env.call('models', [])))
    } catch (error) {
      return { ok: false, error: wireErrorOf(error) }
    }
  }

  const viewOf = (id: number, session: Session): SessionView => ({ id, usage: tokensOf(session.system, session.history), quota: session.model.contextTokens })

  function enrol (session: Session): SessionView {
    lastId += 1
    sessions.set(lastId, session)
    env.count('session')
    return viewOf(lastId, session)
  }

  async function availability (options: WireOptions): Promise<Reply<WireAvailability>> {
    if (unmeetable(options) !== null) return ok('unavailable')
    // Before a grant, one constant: whether the person has a model is theirs to keep until the site is allowed to ask.
    const held = await granted(false)
    if (!held.ok || !held.value) return ok('downloadable')
    const listed = await listModels()
    return ok(listed.ok && chooseModel(listed.value, options.inputs.includes('image')) !== undefined ? 'available' : 'unavailable')
  }

  /** The refusal of a request, counted as declined when it is the browser saying the person said no, now or before. */
  function refusedAsDeclined<T> (refusal: Reply<T> & { readonly ok: false }): Reply<T> {
    if (refusal.error.name === 'NotAllowedError') env.count('declined')
    return refusal
  }

  async function create (options: WireOptions, initial: readonly WireMessage[]): Promise<Reply<SessionView>> {
    const activated = env.activated()
    const refusal = unmeetable(options)
    if (refusal !== null) return failure('NotSupportedError', refusal)
    const held = await granted(false)
    if (!held.ok) return refusedAsDeclined(held)
    if (!held.value) {
      if (!activated) { env.count('needs-click'); return failure('NotAllowedError', NEEDS_CLICK) }
      const asked = await granted(true)
      if (!asked.ok) return refusedAsDeclined(asked)
      if (!asked.value) { env.count('declined'); return failure('NotAllowedError', NOT_ALLOWED) }
    }
    const listed = await listModels()
    if (!listed.ok) return listed
    const images = options.inputs.includes('image') || hasImage(initial)
    const model = chooseModel(listed.value, images)
    if (model === undefined) return failure('NotSupportedError', 'No connected AI model can take this input.')
    const [first, ...rest] = initial
    const system = first?.role === 'system' ? first.parts.map((part) => part.type === 'text' ? part.text : '').join('\n') : undefined
    const history = system === undefined ? initial : rest
    const session: Session = { model, system, pinned: history.length, history, destroyed: false, tail: Promise.resolve(), active: new Set() }
    if (!fits(system, history, model.contextTokens)) return quota(tokensOf(system, history), model.contextTokens)
    return ok(enrol(session))
  }

  /** A turn that has already ended, for a session that is gone. */
  const ended = (reply: Reply<never>): TurnHandle => ({ next: async () => reply, cancel: () => {} })

  function turn (id: number, messages: readonly WireMessage[]): TurnHandle {
    const session = sessions.get(id)
    if (session === undefined || session.destroyed) return ended(failure('InvalidStateError', DESTROYED))
    const slot = deferred<void>()
    const before = session.tail
    session.tail = before.then(async () => await slot.promise)
    const stopped = deferred<'stopped'>()
    let source: StreamSource | undefined
    let begun: Promise<Reply<readonly WireMessage[]>> | undefined
    let kept: readonly WireMessage[] = []
    let finished: Reply<TurnStep> | undefined
    let answer = ''
    let over = false
    let overflowed = false

    function end (cancelled: boolean): void {
      if (over) return
      over = true
      session!.active.delete(abort)
      if (cancelled) { stopped.resolve('stopped'); try { source?.cancel() } catch { /* cancel never throws */ } }
      slot.resolve()
    }
    function abort (): void {
      if (over) return
      env.count('aborted')
      finished = failure('AbortError', ABORTED)
      end(true)
    }
    session.active.add(abort)

    function fail (reply: Extract<Reply<never>, { ok: false }>): Reply<never> {
      env.count(outcomeOf(reply.error))
      finished = reply
      end(false)
      return reply
    }

    async function open (): Promise<Reply<readonly WireMessage[]>> {
      await before
      if (over) return failure('AbortError', ABORTED)
      if (hasImage(messages) && !session!.model.images) return failure('NotSupportedError', 'No connected AI model can take this input.')
      const room = makeRoom(session!, messages)
      if (!room.ok) return room
      kept = room.value
      overflowed = kept.length < session!.history.length
      try {
        source = env.stream(respondRequest(session!.model.id, session!.system, [...kept, ...messages]))
      } catch (error) {
        return { ok: false, error: wireErrorOf(error) }
      }
      return ok(kept)
    }

    function commit (): TurnStep {
      const reply: WireMessage[] = answer === '' ? [] : [{ role: 'assistant', parts: [{ type: 'text', text: answer }] }]
      if (!session!.destroyed) session!.history = [...kept, ...messages, ...reply]
      env.count('answered')
      end(false)
      return { done: true, text: '', usage: tokensOf(session!.system, session!.history), overflowed }
    }

    async function next (): Promise<Reply<TurnStep>> {
      for (;;) {
        if (finished !== undefined) return finished
        begun ??= open()
        const opened = await Promise.race([begun, stopped.promise])
        if (finished !== undefined) return finished
        if (opened === 'stopped') return failure('AbortError', ABORTED)
        if (!opened.ok) return fail(opened)
        const read = source!.next()
        read.catch(() => {})
        let step: Awaited<typeof read> | 'stopped'
        try {
          step = await Promise.race([read, stopped.promise])
        } catch (error) {
          return fail({ ok: false, error: wireErrorOf(error) })
        }
        if (finished !== undefined) return finished
        if (step === 'stopped') return failure('AbortError', ABORTED)
        const value = (typeof step.value === 'object' && step.value !== null ? step.value : {}) as { type?: unknown, text?: unknown, stopReason?: unknown }
        if (!step.done) {
          if (value.type === 'text' && typeof value.text === 'string' && value.text !== '') {
            answer += value.text
            return ok({ done: false, text: value.text, usage: tokensOf(session!.system, session!.history), overflowed: false })
          }
          continue
        }
        if (value.stopReason === 'refused') return fail(failure('NotReadableError', 'The AI model declined to answer.'))
        if (value.stopReason === 'cancelled') return fail(failure('AbortError', ABORTED))
        finished = ok(commit())
        return finished
      }
    }

    return { next, cancel: abort }
  }

  async function append (id: number, messages: readonly WireMessage[]): Promise<Reply<{ readonly usage: number, readonly overflowed: boolean }>> {
    const session = sessions.get(id)
    if (session === undefined || session.destroyed) return failure('InvalidStateError', DESTROYED)
    const slot = deferred<void>()
    const before = session.tail
    session.tail = before.then(async () => await slot.promise)
    try {
      await before
      if (session.destroyed) return failure('InvalidStateError', DESTROYED)
      if (hasImage(messages) && !session.model.images) return failure('NotSupportedError', 'No connected AI model can take this input.')
      const room = makeRoom(session, messages)
      if (!room.ok) return room
      const overflowed = room.value.length < session.history.length
      session.history = [...room.value, ...messages]
      return ok({ usage: tokensOf(session.system, session.history), overflowed })
    } finally {
      slot.resolve()
    }
  }

  function clone (id: number): Reply<SessionView> {
    const session = sessions.get(id)
    if (session === undefined || session.destroyed) return failure('InvalidStateError', DESTROYED)
    return ok(enrol({ model: session.model, system: session.system, pinned: session.pinned, history: session.history, destroyed: false, tail: Promise.resolve(), active: new Set() }))
  }

  function destroy (id: number): void {
    const session = sessions.get(id)
    if (session === undefined) return
    session.destroyed = true
    sessions.delete(id)
    for (const abort of [...session.active]) abort()
  }

  const measure = (id: number, messages: readonly WireMessage[]): Reply<number> => {
    const session = sessions.get(id)
    return session === undefined || session.destroyed ? failure('InvalidStateError', DESTROYED) : ok(tokensOf(undefined, messages))
  }

  return { availability, create, turn, append, measure, clone, destroy }
}
