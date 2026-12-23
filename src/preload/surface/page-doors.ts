// The page doors: the `window` names integrations declare (a Crypto's `page`), installed into an ordinary tab's main world from the list main answered as the document started. Everything a door
// answers is asked of main over two control methods, `door.request` and `door.wait`, which carry it out as the origin's own code calls; nothing here knows a method, a coin or a key,
// and no code of an integration runs in the page.
//
// SERIALISED, like `installOrivon`: `contextBridge.executeInMainWorld` takes this function's source and evaluates it fresh in the page's world, so every helper is declared inside the
// body and nothing is read from this module's scope. It reads the page-caller check itself, once, at install time.
import type { DrawnDoor } from '../../main/shell/page-doors-list.js'

export type { DrawnDoor }

/** What the isolated world answers to one call: the value, the error main worded, or how the control channel itself refused it. */
export type DoorReply =
  | { readonly ok: true, readonly result: unknown }
  | { readonly ok: false, readonly code: number | string, readonly message: string, readonly data?: string }
  | { readonly ok: false, readonly transport: 'denied' | 'limit' | 'invalid' | 'internal' }

/** What one wait for events came to: events to deliver, a wait that ended with none, a wait to repeat after a pause, or an answer that means no more waiting. */
export type DoorPollReply =
  | { readonly kind: 'events', readonly events: ReadonlyArray<{ readonly name: string, readonly value: unknown }> }
  | { readonly kind: 'idle' }
  | { readonly kind: 'wait' }
  | { readonly kind: 'stop' }

/** The closures the isolated world hands over. Neither rejects: an error crosses `contextBridge` as data, because a thrown object arrives with its `code` dropped. */
export interface DoorBridge {
  readonly request: (door: string, method: string, args: readonly unknown[]) => Promise<DoorReply>
  readonly wait: (door: string) => Promise<DoorPollReply>
}

/**
 * Runs IN THE MAIN WORLD. `target` defaults to the real `window`; a test passes a stand-in so the one shared global environment is never touched. A name the window already has is
 * never taken. The page-caller check is read from the internal-net slot once and kept in this closure; without it every call is refused. This must run after `exposeOrivon()` and
 * before `exposeFetchRoute()`, which releases the slot.
 */
export function installPageDoors (bridge: DoorBridge, doors: readonly DrawnDoor[], target: object = typeof window === 'undefined' ? {} : window): void {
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

  /** The three members a provider of this kind locks, so no later script swaps what the page's own calls and listeners go through. */
  function lock (provider: object, name: 'request' | 'on' | 'removeListener', value: unknown): void {
    // orivon:locked-global -- a member of a door's provider, not a global of the page: a script must not swap the request another script of the page calls
    if (name === 'request') Object.defineProperty(provider, 'request', { value, writable: false, configurable: false, enumerable: true })
    // orivon:locked-global -- the same, for the listener registration
    else if (name === 'on') Object.defineProperty(provider, 'on', { value, writable: false, configurable: false, enumerable: true })
    // orivon:locked-global -- the same, for the listener removal
    else Object.defineProperty(provider, 'removeListener', { value, writable: false, configurable: false, enumerable: true })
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
    let counter = 0

    /** How one call ends for the page: a value or an error, or for a json-rpc door a response either way. */
    function shaped (id: string, reply: DoorReply): Promise<unknown> {
      if (typeof reply === 'object' && reply !== null && reply.ok === true) return Promise.resolve(jsonRpc ? { jsonrpc: '2.0', id, result: reply.result === undefined ? null : reply.result } : reply.result)
      let code: number | string = door.absent.code
      let message = 'Internal error'
      let data: string | undefined
      if (typeof reply === 'object' && reply !== null) {
        if ('transport' in reply) {
          if (reply.transport === 'denied') code = door.declined.code
          message = reply.transport === 'limit' ? 'Too many requests.' : reply.transport === 'invalid' ? "The request's parameters could not be sent." : reply.transport === 'denied' ? 'The requested method has not been authorized.' : message
        } else if (typeof reply.message === 'string' && (typeof reply.code === 'number' || typeof reply.code === 'string')) {
          code = reply.code
          message = reply.message
          data = reply.data
        }
      }
      if (!jsonRpc) return Promise.reject(errorOf(code, message, data))
      return Promise.resolve({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } })
    }

    function ask (entry: (...args: never[]) => unknown, method: string, args: unknown[]): Promise<unknown> {
      counter += 1
      const id = String(counter)
      if (!allowed(entry)) return shaped(id, { ok: false, code: door.declined.code, message: "The caller could not be attributed to this page's own script." })
      let pending: Promise<DoorReply>
      try {
        pending = send(door.name, method, args)
      } catch {
        return shaped(id, { ok: false, transport: 'invalid' })
      }
      return pending.then(
        (reply) => shaped(id, reply),
        () => shaped(id, { ok: false, transport: 'internal' })
      )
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
      const call = function (...args: unknown[]): Promise<unknown> { return ask(call, method, args) }
      member(method, call)
    }
    for (const [name, value] of Object.entries(door.constants ?? {})) member(name, () => value)

    const events = door.events
    if (events !== undefined) {
      const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
      let waiting = false
      const watched = (): number => {
        let count = 0
        for (const held of listeners.values()) count += held.size
        return count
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
      function deliver (name: unknown, value: unknown): void {
        if (typeof name !== 'string' || !events!.includes(name)) return
        for (const listener of Array.from(listeners.get(name) ?? [])) {
          // A listener that throws is the page's to see, and the others still hear the event.
          try { listener(heard(value)) } catch (error) { setTimeout(() => { throw error }, 0) }
        }
      }
      const pause = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, REPEAT_AFTER_MS) })

      async function wait (): Promise<void> {
        waiting = true
        try {
          while (watched() > 0) {
            const started = Date.now()
            let reply: DoorPollReply
            try { reply = await waitFor(door.name) } catch { return }
            if (typeof reply !== 'object' || reply === null || reply.kind === 'stop') return
            if (reply.kind === 'events' && Array.isArray(reply.events)) {
              for (const event of reply.events) if (typeof event === 'object' && event !== null) deliver(event.name, event.value)
            }
            // After events as well: what answers may always have one more.
            if (reply.kind === 'wait' || Date.now() - started < REPEAT_AFTER_MS) await pause()
          }
        } finally {
          waiting = false
        }
      }

      // Like a call, a listener from a script that is not the page's own hears nothing.
      function register (name: unknown, listener: unknown, entry: (...args: never[]) => unknown): void {
        if (typeof name !== 'string' || typeof listener !== 'function' || !events!.includes(name) || !allowed(entry)) return
        const held = listeners.get(name) ?? new Set<(...args: unknown[]) => void>()
        held.add(listener as (...args: unknown[]) => void)
        listeners.set(name, held)
        if (!waiting) void wait()
      }
      const unregister = (name: unknown, listener: unknown): void => { if (typeof name === 'string') listeners.get(name)?.delete(listener as (...args: unknown[]) => void) }
      function on (name: unknown, listener: unknown): unknown { register(name, listener, on); return provider }
      function addListener (name: unknown, listener: unknown): unknown { register(name, listener, addListener); return provider }
      function removeListener (name: unknown, listener: unknown): unknown { unregister(name, listener); return provider }
      function off (name: unknown, listener: unknown): unknown { unregister(name, listener); return provider }
      function removeAllListeners (name?: unknown): unknown {
        if (typeof name === 'string') listeners.delete(name)
        else listeners.clear()
        return provider
      }
      lock(provider, 'on', on)
      lock(provider, 'removeListener', removeListener)
      put(provider, 'addListener', addListener)
      put(provider, 'off', off)
      put(provider, 'removeAllListeners', removeAllListeners)
    }

    // Writable and configurable: another wallet's script may take the name, as it can in any browser; the announce below still hands this one.
    put(place.object, place.member, provider)

    const announce = door.announce
    if (announce === undefined) return
    if ('list' in announce) {
      if (announce.list.includes('.')) return
      const entry = Object.freeze({ id: door.name, name: door.title, icon: door.icon })
      try {
        const held = host[announce.list]
        if (Array.isArray(held)) {
          if (!held.some((other) => typeof other === 'object' && other !== null && (other as { id?: unknown }).id === door.name)) held.push(entry)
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
