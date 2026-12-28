// The page doors: the `window` names integrations declare (a Crypto's `page`), installed into an ordinary tab's main world from the list main answered as the document started. Everything a door
// answers is asked of main over two control methods, `door.request` and `door.wait`, which carry it out as the origin's own code calls; nothing here knows a method, a coin or a key,
// and no code of an integration runs in the page.
//
// SERIALISED, like `installOrivon`: `contextBridge.executeInMainWorld` takes this function's source and evaluates it fresh in the page's world, so every helper is declared inside the
// body and nothing is read from this module's scope. It reads the page-caller check itself, once, at install time.
import type { DrawnDoor } from '../../main/shell/page-doors-list.js'
import type { DoorBridge, DoorPollReply, DoorReply } from './page-doors-types.js'

export type { DoorBridge, DoorPollReply, DoorReply, DrawnDoor }

/**
 * Runs IN THE MAIN WORLD. `target` defaults to the real `window`; a test passes a stand-in so the one shared global environment is never touched. A name the window already has is
 * never taken. The page-caller check is read from the internal-net slot once and kept in this closure; without it every call is refused. This must run after `exposeOrivon()` and
 * before `exposeFetchRoute()`, which releases the slot.
 */
export function installPageDoors (bridge: DoorBridge, doors: readonly DrawnDoor[], target: object = typeof window === 'undefined' ? {} : window): void {
  'strict in the page'
  const host = target as {
    CustomEvent?: typeof CustomEvent
    structuredClone?: (value: unknown) => unknown
    crypto?: { getRandomValues?: (bytes: Uint8Array) => Uint8Array }
    addEventListener?: (type: string, listener: () => void) => void
    dispatchEvent?: (event: Event) => boolean
    [key: symbol]: unknown
    [key: string]: unknown
  }
  const slot = host[Symbol.for('orivon.internal-net')] as { callerIsPage?: (exclude: (...args: never[]) => unknown) => boolean } | undefined
  const callerIsPage = typeof slot?.callerIsPage === 'function' ? slot.callerIsPage : undefined
  const EventCtor = host.CustomEvent
  const clone = host.structuredClone?.bind(host)
  const randomValues = host.crypto?.getRandomValues?.bind(host.crypto)
  const send = bridge.request
  const waitFor = bridge.wait
  const addPageListener = host.addEventListener?.bind(host)
  const dispatch = host.dispatchEvent?.bind(host)
  const REPEAT_AFTER_MS = 1_000
  /** The objects this function made for names of two parts, the only ones a second door may add to. */
  const namespaces = new Map<string, Record<string, unknown>>()
  const has = (object: object, name: string): boolean => name in object
  // A plain assignment: writable, configurable and enumerable, the descriptor a platform global carries. Every caller has seen that the name is absent, so no setter runs.
  const put = (object: object, name: string, value: unknown): void => { (object as Record<string, unknown>)[name] = value }
  /**
   * The three members a provider of this kind locks, so no later script swaps what the page's own calls and listeners go through. A getter with no setter, and not a fixed value: a
   * wallet kit's Proxy of the provider may then answer a `request` of its own, which a Proxy may not do for a fixed value.
   */
  function lock (provider: object, name: 'request' | 'on' | 'removeListener', value: unknown): void {
    // orivon:locked-global -- a member of a door's provider, not a global of the page: a script must not swap the request another script of the page calls
    if (name === 'request') Object.defineProperty(provider, 'request', { get: () => value, configurable: false, enumerable: true })
    // orivon:locked-global -- the same, for the listener registration
    else if (name === 'on') Object.defineProperty(provider, 'on', { get: () => value, configurable: false, enumerable: true })
    // orivon:locked-global -- the same, for the listener removal
    else Object.defineProperty(provider, 'removeListener', { get: () => value, configurable: false, enumerable: true })
  }
  function allowed (entry: (...args: never[]) => unknown): boolean {
    try { return callerIsPage !== undefined && callerIsPage(entry) } catch { return false }
  }
  // Not crypto.randomUUID(): it exists only in a secure context, and a plain http page would lose the announce to a TypeError.
  function freshUuid (): string {
    const bytes = new Uint8Array(16)
    if (randomValues !== undefined) randomValues(bytes)
    else for (let index = 0; index < 16; index += 1) bytes[index] = Math.floor(Math.random() * 256)
    bytes[6] = (bytes[6]! & 0x0f) | 0x40
    bytes[8] = (bytes[8]! & 0x3f) | 0x80
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
  function errorOf (code: number | string, message: string, data?: unknown): Error {
    const error = new Error(message) as Error & { code: number | string, data?: unknown }
    error.code = code
    if (typeof data === 'string') error.data = data
    return error
  }

  /** Where `name` goes: the object that holds it and its member, or null when the window has something of that name. */
  function placeFor (name: string): { readonly object: object, readonly member: string } | null {
    const [first, second] = name.split('.') as [string, string | undefined]
    if (second === undefined) return has(target, first) ? null : { object: target, member: first }
    let namespace = namespaces.get(first)
    if (namespace === undefined) {
      if (has(target, first)) return null
      namespace = {}
      namespaces.set(first, namespace)
      put(target, first, namespace)
    }
    return Object.prototype.hasOwnProperty.call(namespace, second) ? null : { object: namespace, member: second }
  }

  function install (door: DrawnDoor): void {
    const place = placeFor(door.name)
    if (place === null) return
    const jsonRpc = door.failure === 'json-rpc'
    const provider: Record<string, unknown> = {}
    const events = door.events
    const values = door.values
    const connection = door.connection
    const older = door.older
    let counter = 0

    type Failure = Error & { code: number | string, data?: unknown }
    type Outcome = { readonly ok: true, readonly result: unknown } | { readonly ok: false, readonly error: Failure }
    type Listener = ((...args: unknown[]) => void) & { listener?: unknown }
    type Payload = { readonly id?: unknown, readonly jsonrpc?: unknown, readonly method?: unknown, readonly params?: unknown }

    function failureOf (reply: DoorReply | undefined): Failure {
      let code: number | string = door.absent.code
      let message = 'Internal error'
      let data: string | undefined
      if (typeof reply === 'object' && reply !== null && reply.ok === false) {
        if ('transport' in reply) {
          if (reply.transport === 'denied') code = door.declined.code
          message = reply.transport === 'limit' ? 'Too many requests.' : reply.transport === 'invalid' ? "The request's parameters could not be sent." : reply.transport === 'denied' ? 'The requested method has not been authorized.' : message
        } else if (typeof reply.message === 'string' && (typeof reply.code === 'number' || typeof reply.code === 'string')) {
          code = reply.code
          message = reply.message
          data = reply.data
        }
      }
      return errorOf(code, message, data) as Failure
    }
    const errorFields = (error: Failure): { code: number | string, message: string, data?: unknown } => ({ code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) })
    const unattributed = (): Failure => errorOf(door.declined.code, "The caller could not be attributed to this page's own script.") as Failure

    // -- what a page reads at once ------------------------------------------------
    /** What each value was last answered, as its requests and event carry it. */
    const held = new Map<string, unknown>()
    /** The number of the request (or event) that last set a value, so a slow answer never undoes a later one. */
    const setAt = new Map<string, number>()
    const reading = new Set<string>()
    const triedAt = new Map<string, number>()
    let order = 0
    let connected = true
    let saidUp = false
    /** Whether the page read a value: it then follows the events, listener or not. */
    let followed = false
    let stopped = false

    const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)
    function sayUp (name: string, raw: unknown): void {
      if (connection === undefined || connection.value !== name || saidUp || raw === null) return
      saidUp = true
      connected = true
      deliver(connection.up, { [name]: raw })
    }

    function keep (name: string, raw: unknown, at: number): void {
      const value = values![name]!
      if (at < (setAt.get(name) ?? 0)) return
      setAt.set(name, at)
      const known = held.has(name)
      if (known && same(held.get(name), raw)) return
      held.set(name, raw)
      if (known && value.event !== undefined) deliver(value.event, raw)
      sayUp(name, raw)
    }

    /** What the answer of the request `asked` says of the values. */
    function learn (asked: unknown, result: unknown, at: number): void {
      if (values === undefined || typeof asked !== 'string') return
      for (const name of Object.keys(values)) {
        const value = values[name]!
        if (asked === value.read || value.also?.includes(asked) === true) keep(name, result === undefined ? null : result, at)
        else if (value.clears?.includes(asked) === true) keep(name, value.first === true ? [] : null, at)
      }
    }

    /** Sends one call to main, and learns from what it answers before anyone reads it. */
    function carry (method: string, args: unknown[]): Promise<Outcome> {
      order += 1
      const at = order
      const asked = method === 'request' ? (args[0] as { method?: unknown } | null | undefined)?.method : undefined
      let pending: Promise<DoorReply>
      try {
        pending = send(door.name, method, args)
      } catch {
        return Promise.resolve({ ok: false, error: failureOf({ ok: false, transport: 'invalid' }) })
      }
      return pending.then(
        (reply): Outcome => {
          if (typeof reply !== 'object' || reply === null || reply.ok !== true) return { ok: false, error: failureOf(reply) }
          learn(asked, reply.result, at)
          return { ok: true, result: reply.result }
        },
        (): Outcome => ({ ok: false, error: failureOf({ ok: false, transport: 'internal' }) })
      )
    }

    /** Reads each value not yet known, once at a time and not again within a moment. */
    function seed (): void {
      if (values === undefined) return
      for (const name of Object.keys(values)) {
        const { read } = values[name]!
        if (held.has(name) || reading.has(read) || Date.now() - (triedAt.get(read) ?? 0) < REPEAT_AFTER_MS) continue
        reading.add(read)
        triedAt.set(read, Date.now())
        const done = (): void => { reading.delete(read) }
        void carry('request', [{ method: read }]).then(done, done)
      }
    }

    function valueOf (name: string): unknown {
      const raw = held.get(name)
      if (values![name]!.first === true) return Array.isArray(raw) && raw.length > 0 ? raw[0] as unknown : null
      return raw === undefined ? null : raw
    }

    // -- the listeners --------------------------------------------------------------
    const listeners = new Map<string, Listener[]>()
    let waiting = false
    let maxListeners = 100
    const watched = (): number => {
      return Array.from(listeners).reduce((count, [name, list]) => count + (events?.includes(name) === true ? list.length : 0), 0)
    }

    /** What a listener is called with: a copy of its own, and an error for a value that is one. */
    function heard (value: unknown): unknown {
      if (typeof value === 'object' && value !== null && !jsonRpc) {
        const keys = Object.keys(value)
        const { code, message } = value as { code?: unknown, message?: unknown }
        if (keys.length === 2 && (typeof code === 'number' || typeof code === 'string') && typeof message === 'string') return errorOf(code, message)
      }
      return clone === undefined ? value : clone(value)
    }
    /** A listener that throws is the page's to see, and the others still hear the event. */
    function tell (listener: Listener, args: unknown[]): void {
      try { listener.apply(provider, args) } catch (error) { setTimeout(() => { throw error }, 0) }
    }
    function deliver (name: unknown, value: unknown): void {
      if (typeof name !== 'string' || events === undefined || !events.includes(name)) return
      for (const listener of Array.from(listeners.get(name) ?? [])) tell(listener, [heard(value)])
    }

    /** An event main sent: one a value follows is heard once for each change of it, however it was first learned. */
    function arrived (name: unknown, value: unknown): void {
      if (connection !== undefined && name === connection.up) connected = true
      if (connection !== undefined && name === connection.down) connected = false
      let follows = false
      let changed = false
      for (const each of Object.keys(values ?? {})) {
        if (values![each]!.event !== name) continue
        follows = true
        order += 1
        setAt.set(each, order)
        if (held.has(each) && same(held.get(each), value)) continue
        changed = true
        held.set(each, value)
      }
      if (follows && !changed) return
      deliver(name, value)
      for (const each of Object.keys(values ?? {})) if (values![each]!.event === name) sayUp(each, value)
    }

    const pause = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, REPEAT_AFTER_MS) })

    async function wait (): Promise<void> {
      waiting = true
      try {
        while (watched() > 0 || followed) {
          const started = Date.now()
          let reply: DoorPollReply
          try { reply = await waitFor(door.name) } catch { stopped = true; return }
          if (typeof reply !== 'object' || reply === null || reply.kind === 'stop') { stopped = true; return }
          if (reply.kind === 'events' && Array.isArray(reply.events)) {
            for (const event of reply.events) if (typeof event === 'object' && event !== null) arrived(event.name, event.value)
          }
          // A value no answer has given yet is asked again.
          seed()
          // After events as well: what answers may always have one more.
          if (reply.kind === 'wait' || Date.now() - started < REPEAT_AFTER_MS) await pause()
        }
      } finally {
        waiting = false
      }
    }

    /** The page touched the provider: its values are read, and followed once the page read one or listens. */
    function wake (): void {
      seed()
      if (events !== undefined && !waiting && (watched() > 0 || (followed && !stopped))) void wait()
    }
    function looked (): void { followed = true; wake() }

    // -- calls ----------------------------------------------------------------------
    function perform (entry: (...args: never[]) => unknown, method: string, args: unknown[]): Promise<Outcome> {
      if (!allowed(entry)) return Promise.resolve({ ok: false, error: unattributed() })
      wake()
      return carry(method, args)
    }

    /** How one call ends for the page: a value or an error, or for a json-rpc door a response either way. */
    function ask (entry: (...args: never[]) => unknown, method: string, args: unknown[]): Promise<unknown> {
      counter += 1
      const id = String(counter)
      return perform(entry, method, args).then((outcome) => {
        if (jsonRpc) return outcome.ok ? { jsonrpc: '2.0', id, result: outcome.result === undefined ? null : outcome.result } : { jsonrpc: '2.0', id, error: errorFields(outcome.error) }
        if (outcome.ok) return outcome.result
        throw outcome.error
      })
    }

    function member (path: string, value: unknown): void {
      const [first, second] = path.split('.') as [string, string | undefined]
      if (second === undefined) {
        if (first === 'request') lock(provider, 'request', value)
        else put(provider, first, value)
        return
      }
      if (!Object.prototype.hasOwnProperty.call(provider, first)) put(provider, first, {})
      put(provider[first] as object, second, value)
    }

    for (const method of door.methods) {
      // An async function, since web3.js tells a provider that answers a promise from one that takes a callback by that. A callback given beside the arguments has nowhere to go.
      const call = async function (...args: unknown[]): Promise<unknown> {
        while (args.length > 1 && typeof args[args.length - 1] === 'function') args.pop()
        return await ask(call, method, args)
      }
      member(method, call)
    }
    for (const [name, value] of Object.entries(door.constants ?? {})) member(name, () => value)

    for (const name of Object.keys(values ?? {})) {
      const get = (): unknown => {
        if (!allowed(get)) return null
        looked()
        return valueOf(name)
      }
      // A getter and no setter, as such a provider's values are: a member of the door's object and no global of the page, so a script may still redefine it.
      Object.defineProperties(provider, { [name]: { get, configurable: true, enumerable: true } })
    }
    if (connection !== undefined) {
      const says = function (): boolean {
        if (allowed(says)) looked()
        return connected
      }
      member(connection.says, says)
    }

    if (older !== undefined) installOlder(older)
    if (events !== undefined) installEmitter()

    function installOlder (the: NonNullable<DrawnDoor['older']>): void {
      for (const [name, value] of Object.entries(the.resolves ?? {})) member(name, () => Promise.resolve(value))
      const enableWith = the.enable
      if (enableWith !== undefined) {
        const enable = function (): Promise<unknown> {
          return perform(enable, 'request', [{ method: enableWith }]).then((outcome) => { if (outcome.ok) return outcome.result; throw outcome.error })
        }
        member('enable', enable)
      }
      if (the.send !== true) return

      const argsOf = (method: unknown, params: unknown): unknown[] => [params === undefined || params === null ? { method } : { method, params }]
      const response = (id: unknown, outcome: Outcome): Record<string, unknown> => outcome.ok ? { id, jsonrpc: '2.0', result: outcome.result === undefined ? null : outcome.result } : { id, jsonrpc: '2.0', error: errorFields(outcome.error) }
      function answer (callback: (error: unknown, result: unknown) => void, error: unknown, result: unknown): void {
        try { callback(error, result) } catch (thrown) { setTimeout(() => { throw thrown }, 0) }
      }
      /** A payload, or a list of them, answered through a callback; a list's failures are in its responses. */
      function called (entry: (...args: never[]) => unknown, payload: unknown, callback: (error: unknown, result: unknown) => void): void {
        const one = (each: unknown): Promise<{ readonly outcome: Outcome, readonly id: unknown }> => {
          const { id, method, params } = (typeof each === 'object' && each !== null ? each : {}) as Payload
          return perform(entry, 'request', argsOf(method, params)).then((outcome) => ({ outcome, id }))
        }
        if (Array.isArray(payload)) {
          void Promise.all(payload.map(one)).then((done) => { answer(callback, null, done.map(({ outcome, id }) => response(id, outcome))) })
          return
        }
        void one(payload).then(({ outcome, id }) => { answer(callback, outcome.ok ? null : outcome.error, response(id, outcome)) })
      }
      /** `send(payload)` with no callback: only what the page already holds can be answered at once. */
      function now (entry: (...args: never[]) => unknown, payload: Payload): Record<string, unknown> {
        if (!allowed(entry)) throw unattributed()
        const { id, jsonrpc, method, params } = payload
        const known = the.now
        const rule = typeof method === 'string' && known !== undefined && Object.prototype.hasOwnProperty.call(known, method) ? known[method] : undefined
        if (rule === undefined) throw errorOf(door.absent.code, `${String(method)} cannot be answered at once: give send a callback.`)
        let result: unknown
        if ('answer' in rule) {
          result = rule.answer
          if (rule.sends === true) void perform(entry, 'request', argsOf(method, params))
        } else {
          looked()
          const found = valueOf('value' in rule ? rule.value : rule.list)
          result = 'value' in rule ? found : found === null ? [] : [found]
        }
        return { id, jsonrpc, result }
      }
      const sendMethod = function (first: unknown, second?: unknown): unknown {
        if (typeof first === 'string' && (second === undefined || Array.isArray(second))) {
          counter += 1
          const id = counter
          return perform(sendMethod, 'request', argsOf(first, second)).then((outcome) => { if (outcome.ok) return response(id, outcome); throw outcome.error })
        }
        if (typeof second === 'function') { called(sendMethod, first, second as (error: unknown, result: unknown) => void); return undefined }
        return now(sendMethod, (typeof first === 'object' && first !== null ? first : {}) as Payload)
      }
      const sendAsync = function (payload: unknown, callback: unknown): void {
        if (typeof callback !== 'function') throw new TypeError('sendAsync needs a callback')
        called(sendAsync, payload, callback as (error: unknown, result: unknown) => void)
      }
      member('send', sendMethod)
      member('sendAsync', sendAsync)
    }

    function installEmitter (): void {
      // Like a call, a listener from a script that is not the page's own hears nothing.
      function register (name: unknown, listener: unknown, entry: (...args: never[]) => unknown, how: { first?: boolean, once?: boolean }): void {
        if (typeof name !== 'string' || typeof listener !== 'function' || !allowed(entry)) return
        let added = listener as Listener
        if (how.once === true) {
          let fired = false
          const wrapper: Listener = function (...args: unknown[]): void {
            if (fired) return
            fired = true
            unregister(name, wrapper)
            ;(listener as Listener).apply(provider, args)
          }
          wrapper.listener = listener
          added = wrapper
        }
        const list = listeners.get(name) ?? []
        if (how.first === true) list.unshift(added)
        else list.push(added)
        listeners.set(name, list)
        if (events!.includes(name)) wake()
      }
      const unregister = (name: unknown, listener: unknown): void => {
        const list = typeof name === 'string' ? listeners.get(name) : undefined
        if (list === undefined) return
        for (let index = list.length - 1; index >= 0; index -= 1) {
          if (list[index] !== listener && list[index]!.listener !== listener) continue
          list.splice(index, 1)
          break
        }
        if (list.length === 0) listeners.delete(name as string)
      }
      function on (name: unknown, listener: unknown): unknown { register(name, listener, on, {}); return provider }
      function addListener (name: unknown, listener: unknown): unknown { register(name, listener, addListener, {}); return provider }
      function once (name: unknown, listener: unknown): unknown { register(name, listener, once, { once: true }); return provider }
      function prependListener (name: unknown, listener: unknown): unknown { register(name, listener, prependListener, { first: true }); return provider }
      function prependOnceListener (name: unknown, listener: unknown): unknown { register(name, listener, prependOnceListener, { first: true, once: true }); return provider }
      function removeListener (name: unknown, listener: unknown): unknown { unregister(name, listener); return provider }
      function off (name: unknown, listener: unknown): unknown { unregister(name, listener); return provider }
      function removeAllListeners (name?: unknown): unknown {
        if (typeof name === 'string') listeners.delete(name)
        else listeners.clear()
        return provider
      }
      function emit (name: unknown, ...args: unknown[]): boolean {
        const list = typeof name === 'string' && allowed(emit) ? listeners.get(name) : undefined
        if (list === undefined) return false
        for (const listener of Array.from(list)) tell(listener, args)
        return true
      }
      const registered = (name: unknown): Listener[] => typeof name === 'string' ? listeners.get(name) ?? [] : []
      function rawListeners (name: unknown): unknown[] { return allowed(rawListeners) ? Array.from(registered(name)) : [] }
      function listenersOf (name: unknown): unknown[] { return allowed(listenersOf) ? registered(name).map((each) => each.listener ?? each) : [] }
      lock(provider, 'on', on)
      lock(provider, 'removeListener', removeListener)
      const members: ReadonlyArray<readonly [string, unknown]> = [
        ['addListener', addListener], ['once', once], ['prependListener', prependListener], ['prependOnceListener', prependOnceListener], ['off', off], ['removeAllListeners', removeAllListeners],
        ['emit', emit], ['listeners', listenersOf], ['rawListeners', rawListeners], ['listenerCount', (name: unknown): number => registered(name).length],
        ['eventNames', (): string[] => Array.from(listeners.keys())],
        ['setMaxListeners', (count: unknown): unknown => { if (typeof count === 'number' && count >= 0) maxListeners = count; return provider }],
        ['getMaxListeners', (): number => maxListeners]
      ]
      for (const [name, value] of members) put(provider, name, value)
    }

    // Writable and configurable: another wallet's script may take the name, as it can in any browser; the announce below still hands this one.
    put(place.object, place.member, provider)
    if (door.initialized === true && typeof EventCtor === 'function' && dispatch !== undefined) dispatch(new EventCtor(`${door.name}#initialized`))

    const announce = door.announce
    if (announce === undefined) return
    if ('list' in announce) {
      if (announce.list.includes('.')) return
      const entry = Object.freeze({ id: door.name, name: door.title, icon: door.icon })
      try {
        const list = host[announce.list]
        if (Array.isArray(list)) {
          if (!list.some((other) => typeof other === 'object' && other !== null && (other as { id?: unknown }).id === door.name)) list.push(entry)
        } else if (!has(target, announce.list)) {
          put(target, announce.list, [entry])
        }
      } catch { /* a page that locked the list keeps it; the door is still reachable by its name */ }
      return
    }
    if (typeof EventCtor !== 'function' || addPageListener === undefined || dispatch === undefined) return
    const detail = Object.freeze({ info: Object.freeze({ uuid: freshUuid(), name: door.title, icon: door.icon, rdns: announce.rdns }), provider })
    const say = (): void => { dispatch(new EventCtor(announce.event, { detail })) }
    addPageListener(announce.asks, say)
    say()
  }

  for (const door of doors) {
    // One door that cannot be drawn costs that door alone.
    try { install(door) } catch (error) { console.error('[orivon] a page door was not installed', error) }
  }
}
