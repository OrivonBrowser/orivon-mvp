// `LanguageModel`, the web's Prompt API, over the person's models: installed into the main world of the top frame of a secure page (../expose-language-model.ts), and nowhere else. A site written for the
// web's own API runs unchanged and learns nothing it could not learn through `orivon.use('LLM_0_1')`. This half builds what the page holds: the class, its sessions,
// the streams and the errors, from the objects and bytes the page passes. The conversations, the quota, and every call to the browser are the other half's
// (./language-model-core.ts, in the isolated world), reached through the one `core` object this function is given and keeps in its closure.
//
// SERIALISED, like `installWebln`: `contextBridge.executeInMainWorld` takes this function's source and evaluates it fresh in the page's world, so every
// helper is declared inside the body and nothing is read from this module's scope. It reads the page-caller check from the internal-net slot once, at install.

import type { LanguageModelCore, Reply, SessionView, TurnHandle, WireError, WireMessage, WireOptions, WirePart } from './language-model-wire.js'

/**
 * Runs IN THE MAIN WORLD. `where` defaults to the real `window`; a test passes a stand-in carrying the constructors it needs. (It has no default value because the body is strict, which a default forbids.) It must run after
 * `exposeOrivon()` and before `exposeFetchRoute()`, which releases the slot the page-caller check is read from.
 */
export function installLanguageModel (core: LanguageModelCore, where?: object): void {
  // Evaluated from its source text, a function is sloppy unless it says so: strict, no page callback reaches a function of this body by `.caller` or `.arguments`.
  'strict in the page'
  const target = where ?? (typeof window === 'undefined' ? {} : window)
  const host = target as Record<string, any> & { [key: symbol]: unknown }
  const slot = host[Symbol.for('orivon.internal-net')] as { callerIsPage?: (exclude: (...args: never[]) => unknown) => boolean } | undefined
  const callerIsPage = typeof slot?.callerIsPage === 'function' ? slot.callerIsPage : undefined
  const { DOMException: DOMExceptionCtor, EventTarget: EventTargetCtor, Event: EventCtor, ReadableStream: ReadableStreamCtor, Blob: BlobCtor, OffscreenCanvas: OffscreenCanvasCtor, QuotaExceededError: QuotaExceededCtor } = host
  const drawable = host['createImageBitmap'] as (source: unknown) => Promise<{ width: number, height: number }>
  const apply = Reflect.apply
  const weakGet = WeakMap.prototype.get
  const weakSet = WeakMap.prototype.set
  const states = new WeakMap<object, State>()
  const KEY = {}
  const MAX_ITEMS = 1_024
  const MAX_IMAGE_BYTES = 1_048_576
  const KINDS = ['text', 'image', 'audio', 'tool-call', 'tool-response', 'thought']
  const LANGUAGE = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/
  const CALLER_WORDS = "The caller could not be attributed to this page's own script."

  interface State { id: number, usage: number, quota: number, handler: Record<string, unknown> }

  function exception (error: WireError): Error {
    if (error.name === 'QuotaExceededError') return quotaError(error.message, error.requested, error.quota)
    return new DOMExceptionCtor(error.message, error.name)
  }
  function quotaError (message: string, requested: number | undefined, quota: number | undefined): Error {
    const detail: Record<string, number> = {}
    if (requested !== undefined) detail['requested'] = requested
    if (quota !== undefined) detail['quota'] = quota
    if (typeof QuotaExceededCtor === 'function') return new QuotaExceededCtor(message, detail)
    const made = new DOMExceptionCtor(message, 'QuotaExceededError')
    const numbers: PropertyDescriptorMap = {}
    for (const key of Object.keys(detail)) numbers[key] = { value: detail[key], configurable: true, enumerable: true }
    Object.defineProperties(made, numbers)
    return made
  }
  function allowed (entry: (...args: never[]) => unknown): boolean {
    try { return callerIsPage !== undefined && callerIsPage(entry) } catch { return false }
  }
  function stateOf (value: unknown): State {
    const state = typeof value === 'object' && value !== null ? apply(weakGet, states, [value]) as State | undefined : undefined
    if (state === undefined) throw new TypeError('Illegal invocation')
    return state
  }
  function open (value: unknown): PropertyDescriptor {
    return { value, writable: true, configurable: true, enumerable: true }
  }
  /** The signal's reason when it has already fired. */
  function abortedReason (signal: unknown): { reason: unknown } | undefined {
    return typeof signal === 'object' && signal !== null && (signal as AbortSignal).aborted === true ? { reason: (signal as AbortSignal).reason } : undefined
  }
  function readSignal (options: unknown): AbortSignal | undefined {
    const signal = typeof options === 'object' && options !== null ? (options as { signal?: unknown }).signal : undefined
    if (signal === undefined) return undefined
    if (typeof signal !== 'object' || signal === null || typeof (signal as AbortSignal).addEventListener !== 'function') throw new TypeError('signal must be an AbortSignal.')
    return signal as AbortSignal
  }
  function readObject (value: unknown, what: string): Record<string, unknown> {
    if (value === undefined) return {}
    if (typeof value !== 'object' || value === null) throw new TypeError(`${what} must be an object.`)
    return value as Record<string, unknown>
  }
  function readList (value: unknown, what: string): unknown[] {
    if (!Array.isArray(value)) throw new TypeError(`${what} must be a list.`)
    if (value.length > MAX_ITEMS) throw quotaError(`${what} holds more than ${String(MAX_ITEMS)} entries.`, value.length, MAX_ITEMS)
    return Array.from(value)
  }

  /** The expected inputs or outputs of an options object, as the kinds named; each kind is checked, the languages only for their shape (the models answer in any). */
  function expectedKinds (value: unknown, what: string): string[] {
    if (value === undefined) return []
    const kinds: string[] = []
    for (const entry of readList(value, what)) {
      const item = readObject(entry, `An entry of ${what}`)
      const kind = item['type'] === undefined ? 'text' : item['type']
      if (typeof kind !== 'string' || !KINDS.includes(kind)) throw new TypeError(`An entry of ${what} names a type that does not exist.`)
      if (item['languages'] !== undefined) for (const language of readList(item['languages'], 'languages')) if (typeof language !== 'string' || !LANGUAGE.test(language)) throw new RangeError('A language is not a language tag.')
      kinds.push(kind)
    }
    return kinds
  }
  function readCore (options: unknown): WireOptions {
    const read = readObject(options, 'The options')
    return { inputs: expectedKinds(read['expectedInputs'], 'expectedInputs'), outputs: expectedKinds(read['expectedOutputs'], 'expectedOutputs'), tools: read['tools'] === undefined ? 0 : readList(read['tools'], 'tools').length }
  }

  function sniff (bytes: Uint8Array): string | undefined {
    const at = (offset: number, ...expected: number[]): boolean => expected.every((byte, index) => bytes[offset + index] === byte)
    if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png'
    if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
    if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif'
    if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
    return undefined
  }
  /** The encoded bytes of an image the page passed: a Blob, raw bytes, or anything `createImageBitmap` draws, which is encoded as PNG. */
  async function imageBytes (value: unknown): Promise<WirePart> {
    let bytes: Uint8Array
    if (typeof BlobCtor === 'function' && value instanceof BlobCtor) {
      const blob = value as Blob
      if (blob.size > MAX_IMAGE_BYTES) throw quotaError('The image is larger than a session takes.', blob.size, MAX_IMAGE_BYTES)
      bytes = new Uint8Array(await blob.arrayBuffer())
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength))
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value.slice(0))
    } else {
      const bitmap = await drawable(value)
      const canvas = new OffscreenCanvasCtor(bitmap.width, bitmap.height)
      canvas.getContext('2d').drawImage(bitmap, 0, 0)
      bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
    }
    if (bytes.length > MAX_IMAGE_BYTES) throw quotaError('The image is larger than a session takes.', bytes.length, MAX_IMAGE_BYTES)
    const mediaType = sniff(bytes)
    if (mediaType === undefined) throw new DOMExceptionCtor('The image is not a PNG, JPEG, WebP or GIF.', 'EncodingError')
    return { type: 'image', mediaType, data: bytes }
  }
  async function readContent (content: unknown, role: string): Promise<WirePart[]> {
    if (typeof content === 'string') return [{ type: 'text', text: content }]
    const parts: WirePart[] = []
    for (const entry of readList(content, 'content')) {
      const item = readObject(entry, 'A content entry')
      if (item['type'] === 'text' && typeof item['value'] === 'string') parts.push({ type: 'text', text: item['value'] })
      else if (item['type'] === 'image' && role !== 'assistant') parts.push(await imageBytes(item['value']))
      else if (item['type'] === 'image' || item['type'] === 'audio') throw new DOMExceptionCtor(`A ${role} message cannot carry ${String(item['type'])} here.`, 'NotSupportedError')
      else throw new TypeError('A content entry is not text or an image.')
    }
    if (parts.length === 0) throw new TypeError('A message has no content.')
    return parts
  }
  /** What a page passed as a prompt, as messages: a string, a list of messages, or a list of content that is one message of the user's. `first` is the initial prompts of a session: a list of messages only, which may be empty and may begin with a system message. */
  async function readMessages (input: unknown, first: boolean): Promise<WireMessage[]> {
    if (typeof input === 'string' && !first) return [{ role: 'user', parts: [{ type: 'text', text: input }] }]
    const list = readList(input, 'The prompt')
    if (list.length === 0) {
      if (first) return []
      throw new TypeError('The prompt is empty.')
    }
    const messages: WireMessage[] = []
    const asContent = !first && list.every((entry) => typeof entry === 'object' && entry !== null && !('role' in entry))
    if (asContent) return [{ role: 'user', parts: await readContent(list, 'user') }]
    for (const [index, entry] of list.entries()) {
      const item = readObject(entry, 'A message')
      const role = item['role']
      if (role !== 'system' && role !== 'user' && role !== 'assistant') throw new TypeError('A message role is system, user or assistant.')
      if (role === 'system' && !(first && index === 0)) throw new TypeError('A system message belongs first among the initial prompts.')
      if (item['prefix'] === true) throw new DOMExceptionCtor('Starting the answer for the model is not supported.', 'NotSupportedError')
      const parts = await readContent(item['content'], role)
      if (role === 'system' && parts.some((part) => part.type !== 'text')) throw new TypeError('A system message is text.')
      messages.push({ role, parts })
    }
    return messages
  }

  function refuseCaller (): Promise<never> { return Promise.reject(new DOMExceptionCtor(CALLER_WORDS, 'NotAllowedError')) }
  const answer = async <T>(reply: Reply<T>): Promise<T> => {
    if (!reply.ok) throw exception(reply.error)
    return reply.value
  }

  async function availability (options?: unknown): Promise<string> {
    if (!allowed(availability)) return await refuseCaller()
    return await answer(await core.availability(readCore(options)))
  }

  class LanguageModel extends EventTargetCtor {
    constructor (key?: unknown, view?: SessionView) {
      if (key !== KEY || view === undefined) throw new TypeError('Illegal constructor')
      super()
      const state: State = { id: view.id, usage: view.usage, quota: view.quota, handler: {} }
      apply(weakSet, states, [this, state])
      for (const name of ['contextoverflow', 'quotaoverflow']) {
        this.addEventListener(name, (event: Event) => {
          const handle = state.handler[name]
          if (typeof handle === 'function') apply(handle, this, [event])
        })
      }
    }
  }

  async function create (options?: unknown): Promise<LanguageModel> {
    if (!allowed(create)) return await refuseCaller()
    const read = readObject(options, 'The options')
    const wire = readCore(read)
    const signal = readSignal(read)
    const monitor = read['monitor']
    if (monitor !== undefined && typeof monitor !== 'function') throw new TypeError('monitor must be a function.')
    const early = abortedReason(signal)
    if (early !== undefined) throw early.reason
    // Nothing downloads, so the monitor is handed a target that never reports progress.
    if (typeof monitor === 'function') apply(monitor, undefined, [new EventTargetCtor()])
    const initial = read['initialPrompts'] === undefined ? [] : await readMessages(read['initialPrompts'], true)
    const view = await answer(await core.create(wire, initial))
    const session = new LanguageModel(KEY, view)
    const end = (): void => { core.destroy(view.id) }
    if (abortedReason(signal) !== undefined) { end(); throw (signal as AbortSignal).reason }
    signal?.addEventListener('abort', end, { once: true })
    return session
  }

  /** What every read of a turn does to the session: the usage it ends at, and the event when older turns made way. */
  function settle (self: LanguageModel, state: State, usage: number, overflowed: boolean): void {
    state.usage = usage
    if (overflowed) for (const name of ['contextoverflow', 'quotaoverflow']) self.dispatchEvent(new EventCtor(name))
  }
  /** Ends `turn` when the page's signal fires; returns what to call once the turn is over. */
  function watch (signal: AbortSignal | undefined, turn: TurnHandle): () => void {
    if (signal === undefined) return () => {}
    const stop = (): void => { turn.cancel() }
    if (abortedReason(signal) !== undefined) stop()
    signal.addEventListener('abort', stop, { once: true })
    return () => { signal.removeEventListener('abort', stop) }
  }
  function promptOptions (options: unknown): AbortSignal | undefined {
    const read = readObject(options, 'The options')
    if (read['responseConstraint'] !== undefined) throw new DOMExceptionCtor('A response constraint is not supported.', 'NotSupportedError')
    if (read['omitResponseConstraintInput'] === true) throw new TypeError('omitResponseConstraintInput needs a responseConstraint.')
    return readSignal(read)
  }

  function prompt (this: LanguageModel, input?: unknown, options?: unknown): Promise<string> {
    if (!allowed(prompt)) return refuseCaller()
    return (async () => {
      const state = stateOf(this)
      const signal = promptOptions(options)
      const early = abortedReason(signal)
      if (early !== undefined) throw early.reason
      const messages = await readMessages(input, false)
      // The signal may have fired while the input was read: nothing is asked then.
      const withdrawn = abortedReason(signal)
      if (withdrawn !== undefined) throw withdrawn.reason
      const turn = core.turn(state.id, messages)
      const done = watch(signal, turn)
      let text = ''
      try {
        for (;;) {
          const reply = await turn.next()
          if (abortedReason(signal) !== undefined) throw (signal as AbortSignal).reason
          if (!reply.ok) throw exception(reply.error)
          if (reply.value.done) { settle(this, state, reply.value.usage, reply.value.overflowed); return text }
          text += reply.value.text
        }
      } finally {
        done()
        // A turn left by a throw still holds the session's queue; ending one that is over does nothing.
        turn.cancel()
      }
    })()
  }

  function promptStreaming (this: LanguageModel, input?: unknown, options?: unknown): ReadableStream<string> {
    if (!allowed(promptStreaming)) throw new DOMExceptionCtor(CALLER_WORDS, 'NotAllowedError')
    const state = stateOf(this)
    const signal = promptOptions(options)
    const early = abortedReason(signal)
    if (early !== undefined) throw early.reason
    let turn: TurnHandle | undefined
    let done = (): void => {}
    let cancelled = false
    const opening = readMessages(input, false)
    opening.catch(() => {})
    const self = this
    return new ReadableStreamCtor({
      async pull (controller: ReadableStreamDefaultController<string>) {
        try {
          if (turn === undefined) {
            const messages = await opening
            if (cancelled) return
            const withdrawn = abortedReason(signal)
            if (withdrawn !== undefined) throw withdrawn.reason
            turn = core.turn(state.id, messages)
            done = watch(signal, turn)
          }
          const reply = await turn.next()
          if (abortedReason(signal) !== undefined) throw (signal as AbortSignal).reason
          if (!reply.ok) throw exception(reply.error)
          if (reply.value.done) { settle(self, state, reply.value.usage, reply.value.overflowed); done(); controller.close() } else controller.enqueue(reply.value.text)
        } catch (error) {
          done()
          turn?.cancel()
          controller.error(error)
        }
      },
      cancel () { cancelled = true; done(); turn?.cancel() }
    })
  }

  function append (this: LanguageModel, input?: unknown, options?: unknown): Promise<void> {
    if (!allowed(append)) return refuseCaller()
    return (async () => {
      const state = stateOf(this)
      const signal = readSignal(readObject(options, 'The options'))
      const early = abortedReason(signal)
      if (early !== undefined) throw early.reason
      const messages = await readMessages(input, false)
      const withdrawn = abortedReason(signal)
      if (withdrawn !== undefined) throw withdrawn.reason
      const added = await answer(await core.append(state.id, messages))
      settle(this, state, added.usage, added.overflowed)
    })()
  }

  function measureInputUsage (this: LanguageModel, input?: unknown, options?: unknown): Promise<number> {
    if (!allowed(measureInputUsage)) return refuseCaller()
    return (async () => {
      const state = stateOf(this)
      const signal = readSignal(readObject(options, 'The options'))
      const early = abortedReason(signal)
      if (early !== undefined) throw early.reason
      return await answer(core.measure(state.id, await readMessages(input, false)))
    })()
  }

  function clone (this: LanguageModel, options?: unknown): Promise<LanguageModel> {
    if (!allowed(clone)) return refuseCaller()
    return (async () => {
      const state = stateOf(this)
      const signal = readSignal(readObject(options, 'The options'))
      const early = abortedReason(signal)
      if (early !== undefined) throw early.reason
      return new LanguageModel(KEY, await answer(core.clone(state.id)))
    })()
  }

  function destroy (this: LanguageModel): void {
    if (!allowed(destroy)) throw new DOMExceptionCtor(CALLER_WORDS, 'NotAllowedError')
    core.destroy(stateOf(this).id)
  }

  const proto = LanguageModel.prototype
  Object.defineProperties(proto, {
    prompt: open(prompt), promptStreaming: open(promptStreaming), append: open(append), measureInputUsage: open(measureInputUsage), measureContextUsage: open(measureInputUsage), clone: open(clone), destroy: open(destroy),
    [Symbol.toStringTag]: { value: 'LanguageModel', configurable: true }
  })
  const accessors: PropertyDescriptorMap = {}
  for (const [names, read] of [[['inputUsage', 'contextUsage'], (state: State) => state.usage], [['inputQuota', 'contextWindow'], (state: State) => state.quota]] as const) {
    for (const name of names) accessors[name] = { get: function (this: LanguageModel) { return read(stateOf(this)) }, configurable: true, enumerable: true }
  }
  for (const name of ['contextoverflow', 'quotaoverflow']) {
    accessors[`on${name}`] = {
      get: function (this: LanguageModel) { return stateOf(this).handler[name] ?? null },
      set: function (this: LanguageModel, value: unknown) { stateOf(this).handler[name] = typeof value === 'function' ? value : null },
      configurable: true,
      enumerable: true
    }
  }
  Object.defineProperties(proto, accessors)
  Object.defineProperties(LanguageModel, { create: open(create), availability: open(availability) })

  // Writable and configurable, as the platform's own interface objects are: a page may replace the name.
  Object.defineProperty(target, 'LanguageModel', { value: LanguageModel, writable: true, configurable: true, enumerable: false })
}
