// The one function handed to `contextBridge.executeInMainWorld` in an integration host. SERIALISED (Function.prototype.toString) and
// re-evaluated fresh in the main world, so every helper it needs is declared INSIDE its own body: no free variables, no imports.
// It stands `window.orivonIntegration` there. The functions the page provides are called, and the error code they throw is read,
// in this world, because the bridge copies an Error without its own properties and an AbortSignal without its prototype.
import type { ProofAsk } from '../integrations/host-protocol.js'
import type { HostBridge } from './integration-host-surface.js'
import type { SurfaceBuilders } from './surface/main-world-bridges.js'

export function installHostApi (bridge: HostBridge, target: { orivonIntegration?: unknown } = typeof window === 'undefined' ? {} : window as unknown as { orivonIntegration?: unknown }, callsOnly = false): void {
  'strict in the page'
  /** A real `Error` carrying the code, as the page would have thrown it. */
  const revive = (error: unknown, fallback = 'unavailable'): Error => {
    let code = fallback
    let message = 'the browser could not do this'
    let platformCode: string | undefined
    try {
      const candidate = error as { code?: unknown, message?: unknown, platformCode?: unknown } | null
      if (typeof candidate?.code === 'string') code = candidate.code
      if (typeof candidate?.message === 'string') message = candidate.message
      if (typeof candidate?.platformCode === 'string') platformCode = candidate.platformCode
    } catch { /* a getter that throws leaves the fallback */ }
    const revived = new Error(message) as Error & { code: string, platformCode?: string }
    revived.name = 'OrivonError'
    revived.code = code
    // The one `platformCode` the browser sends is the spent budget's, which a page may rely on.
    if (platformCode !== undefined) revived.platformCode = platformCode
    return revived
  }
  const invalid = (message: string): Error => revive({ code: 'invalid', message })
  /** The errors `refusal` made. The set stays in this closure, so a function that throws one declined the call on purpose and nothing else can make an error that says so. */
  const refusals = new WeakSet<object>()
  /** The words each error `refusal`, `limit` and `unavailable` made was given for the asker, kept here and nowhere the page can read: only an error this table holds can carry words to the asker. */
  const sayings = new WeakMap<object, string>()
  /** `orivonIntegration.refusal(reason, words?)`: the error for a function to throw when it declines a call on purpose; `reason` is for the log, `words` for the asker. Never throws: a reason that is not text is read as empty, and words that are not text are none. */
  const refusal = (reason?: unknown, words?: unknown): Error => {
    const made = revive({ code: 'invalid', message: typeof reason === 'string' ? reason.slice(0, 2048) : '' })
    refusals.add(made)
    if (typeof words === 'string') sayings.set(made, words)
    return made
  }
  /** The errors `limit` made, kept as `refusals` are: an error that only carries the code `limit` is no answer of this function's own. */
  const limits = new WeakSet<object>()
  /** `orivonIntegration.limit(reason, words?)`: the error for a function to throw when the call reaches a bound the integration keeps for its asker; `reason` is for the log, `words` for the asker. Never throws: a reason that is not text is read as empty, and words that are not text are none. */
  const limit = (reason?: unknown, words?: unknown): Error => {
    const made = revive({ code: 'limit', message: typeof reason === 'string' ? reason.slice(0, 2048) : '' })
    limits.add(made)
    if (typeof words === 'string') sayings.set(made, words)
    return made
  }
  /** The errors `unsent` made, kept as `limits` are: a write is said to have sent and kept nothing by an error this closure made and by nothing else. */
  const unsents = new WeakSet<object>()
  const wasUnsent = (error: unknown): boolean => {
    try {
      return typeof error === 'object' && error !== null && unsents.has(error)
    } catch { /* a proxy that throws made no such error */ }
    return false
  }
  const wasLimit = (error: unknown): boolean => {
    try {
      return typeof error === 'object' && error !== null && limits.has(error)
    } catch { /* a proxy that throws made no limit */ }
    return false
  }
  const wasRefusal = (error: unknown): boolean => {
    try {
      return typeof error === 'object' && error !== null && refusals.has(error)
    } catch { /* a proxy that throws made no refusal */ }
    return false
  }
  /**
   * `orivonIntegration.condition(id, words?, options?)`: hands what it was given to the bridge, which cleans the words and sends them; the browser judges the id and the number of matters. Only
   * `options.standing === true` makes the report a standing one: any other options, and an options object whose `standing` throws when read, make an ordinary report. Returns nothing and
   * never throws, whatever it is given. An id that is no text, and words that are given and are no text, go on as the empty text, which the browser drops and logs; text is cut here to what a message may
   * carry (64 characters of id, 1,024 of words), so a huge string never crosses.
   */
  const condition = (id?: unknown, words?: unknown, options?: unknown): void => {
    try {
      let standing = false
      try {
        standing = typeof options === 'object' && options !== null && (options as { standing?: unknown }).standing === true
      } catch { /* an options object that throws when read makes an ordinary report */ }
      const idText = typeof id === 'string' ? id.slice(0, 64) : ''
      const wordsText = words === undefined ? undefined : typeof words === 'string' ? words.slice(0, 1024) : ''
      if (standing) bridge.condition(idText, wordsText, true)
      else bridge.condition(idText, wordsText)
    } catch { /* a report never fails what the page was doing */ }
  }
  /**
   * `orivonIntegration.report(facts, detail?)`: hands a bounded copy to the bridge, which judges it; a huge value never crosses, and what is no plain object of facts is sent as none,
   * which the browser logs and drops. Returns nothing and never throws, whatever it is given.
   */
  const report = (facts?: unknown, detail?: unknown): void => {
    try {
      let copy: Record<string, unknown> | null = null
      try {
        if (typeof facts === 'object' && facts !== null && !Array.isArray(facts)) {
          const keys = Object.keys(facts)
          if (keys.length <= 128) {
            copy = {}
            for (const key of keys) {
              const value = (facts as Record<string, unknown>)[key]
              copy[key] = typeof value === 'number' || typeof value === 'boolean' ? value : typeof value === 'string' ? value.slice(0, 49) : null
            }
          }
        }
      } catch { copy = null /* facts that throw when read are none */ }
      bridge.report(copy, detail === undefined ? undefined : typeof detail === 'string' ? detail.slice(0, 4097) : null)
    } catch { /* a report never fails what the page was doing */ }
  }
  /**
   * A call's `progress`: hands the text and the fraction to the bridge, which cleans, cuts, paces and sends them. It is the same function whether the browser
   * listens or not, returns nothing and never throws, whatever it is given; only text is passed on, cut here to 1,024 characters (the bridge reads at most
   * 4,096 and a line keeps 100), so a huge string never crosses.
   */
  const progressFor = (id: number) => (detail?: unknown, fraction?: unknown): void => {
    try {
      if (typeof detail !== 'string') return
      bridge.progress(id, detail.length > 1024 ? detail.slice(0, 1024) : detail, typeof fraction === 'number' ? fraction : undefined)
    } catch { /* a line never fails the call */ }
  }
  /**
   * A thrown value is the browser's `unavailable` only if this made it, so no object a function builds itself can carry words to the asker (`sayings`). The browser bounds them as it does
   * a report's words and tells the asker under the integration's name.
   */
  const unavailable = (words: unknown): Error => {
    const made = revive({ code: 'unavailable', message: typeof words === 'string' ? words.slice(0, 2048) : 'the integration could not answer' })
    if (typeof words === 'string') sayings.set(made, words)
    return made
  }
  /**
   * `orivonIntegration.unsent(words)`: the error for a function that writes to throw when its write sent nothing and kept nothing. The browser reads it `unavailable`, and a function that writes ends the
   * router's walk there; `words` are told as `unavailable`'s are. Never throws: words that are not text are none.
   */
  const unsent = (words: unknown): Error => {
    const made = revive({ code: 'unavailable', message: typeof words === 'string' ? words.slice(0, 2048) : 'the integration could not answer' })
    unsents.add(made)
    if (typeof words === 'string') sayings.set(made, words)
    return made
  }
  /**
   * What one call has said of its answer: whether it is proven and at which block. `prove` is the same function whether anyone asked for proof or not, returns nothing
   * and never throws; a block that is no whole number from 0 to 9007199254740991 is dropped and says nothing, a call after the call ended says nothing, and so does one of a
   * function that streams its result. Each call has a mark of its own, so none starts proven.
   */
  const markOf = () => {
    const mark = { proven: false, block: undefined as number | undefined, over: false }
    const prove = (block?: unknown): void => {
      try {
        if (mark.over) return
        if (block !== undefined && !(typeof block === 'number' && Number.isSafeInteger(block) && block >= 0)) return
        mark.proven = true
        mark.block = block as number | undefined
      } catch { /* a mark never fails the call */ }
    }
    return { mark, prove }
  }
  // The name rule of src/standards/type-spec.ts, which this body cannot import: a name that reaches a prototype or breaks a promise is never a function of a handle.
  const NAME = /^[a-z][A-Za-z0-9]{0,63}$/
  const RESERVED = ['then', 'catch', 'finally', 'constructor', 'prototype', 'toString', 'valueOf', 'toJSON', 'code', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__proto__']
  const asList = (value: unknown, what: string): string[] => {
    if (!Array.isArray(value)) throw invalid(`${what} must be a list of strings`)
    const list: string[] = []
    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index]
      if (typeof item !== 'string') throw invalid(`${what} must hold strings only`)
      list.push(item)
    }
    return list
  }

  // The builder of a `CodeStream`, left in the shared slot (surface/main-world-install.ts) in the same synchronous preload turn. The slot is removed here, as its last reader.
  const buildersKey = Symbol.for('orivon.surface-builders')
  const makeCodeStream = (Reflect.getOwnPropertyDescriptor(target, buildersKey)?.value as Partial<SurfaceBuilders> | undefined)?.makeCodeStream
  Reflect.deleteProperty(target, buildersKey)
  /** A function that streams its result gives its `CodeStream` at once; a call that cannot even start fails the stream, as a failure to open it does. */
  const startStream = (code: string, name: string, args: unknown[], serving: number | undefined): unknown => {
    if (makeCodeStream === undefined) throw revive({ code: 'denied', message: 'the stream builder is unavailable in this document' })
    let source: ReturnType<HostBridge['callStream']>
    try {
      source = bridge.callStream(code, name, args, serving)
    } catch (error) {
      source = { next: async () => await Promise.reject(error), cancel: () => {} }
    }
    return makeCodeStream({ next: async () => await source.next(), cancel: () => { source.cancel() } }, (error) => revive(error))
  }

  const buildHandle = (spec: { code?: unknown, functions?: unknown, streams?: unknown } | null, serving: number | undefined, proof: ProofAsk | undefined): unknown => {
    if (spec === null || typeof spec.code !== 'string' || !Array.isArray(spec.functions)) return null
    const code = spec.code
    const streaming = Array.isArray(spec.streams) ? spec.streams as unknown[] : []
    const handle = Object.create(null) as Record<string, unknown>
    handle.code = code
    for (const name of spec.functions as unknown[]) {
      if (typeof name !== 'string' || !NAME.test(name) || RESERVED.includes(name)) continue
      if (streaming.includes(name)) {
        // A stream has no single answer to prove: a call that asked for proof ends `invalid` before anything is sent.
        handle[name] = proof === undefined
          ? (...args: unknown[]): unknown => startStream(code, name, args, serving)
          : (): unknown => {
              if (makeCodeStream === undefined) throw revive({ code: 'denied', message: 'the stream builder is unavailable in this document' })
              const refused = invalid('a function that streams its result is not asked for proof')
              return makeCodeStream({ next: async () => await Promise.reject(refused), cancel: () => {} }, (error) => revive(error))
            }
        continue
      }
      handle[name] = async (...args: unknown[]): Promise<unknown> => {
        try {
          return await bridge.callCode(code, name, args, serving, proof)
        } catch (error) {
          throw revive(error)
        }
      }
    }
    return Object.freeze(handle)
  }

  /** `orivon.use`, for the call `serving` (or for the integration's own behalf when undefined). */
  const useFor = (serving: number | undefined) => async (codes: unknown, options?: unknown): Promise<unknown> => {
    const single = typeof codes === 'string'
    const list = asList(single ? [codes] : codes, 'codes')
    let groups: string[] | undefined
    let proof: ProofAsk | undefined
    if (options !== undefined) {
      if (typeof options !== 'object' || options === null) throw invalid('options must be an object')
      const wanted = (options as { groups?: unknown }).groups
      if (wanted !== undefined) groups = asList(wanted, 'groups')
      const asked = (options as { proof?: unknown }).proof
      if (asked !== undefined) {
        if (asked !== 'with' && asked !== 'only') throw invalid('proof must be with or only')
        proof = asked
      }
    }
    let specs: unknown
    try {
      specs = await bridge.use(list, groups)
    } catch (error) {
      throw revive(error)
    }
    if (!Array.isArray(specs) || specs.length !== list.length) throw revive({ code: 'unavailable', message: 'the browser answered something else than was asked' })
    const handles: unknown[] = []
    for (let index = 0; index < specs.length; index++) handles.push(buildHandle(specs[index] as { code?: unknown, functions?: unknown, streams?: unknown } | null, serving, proof))
    return single ? handles[0] : Object.freeze(handles)
  }

  /** `orivonIntegration.onForget(handler)`: hands the function to the bridge, which calls it with the partitions the browser retired, or none and `cleared` when it retired every one, and the site ids of a Delete's sites it was handed (none for a clear); a handler of fewer than three arguments is not called for ids alone. */
  const onForget = (handler: unknown): void => {
    if (typeof handler !== 'function') throw invalid('onForget takes a function')
    try {
      const hears = handler as (partitions: readonly string[], cleared: boolean, siteIds: readonly string[]) => void | Promise<void>
      // A handler that declares two arguments cannot read the ids, so a message that carries ids alone is not a call it can tell from a retirement of no stamps: it is not called, and the message counts as received.
      bridge.onForget((partitions, cleared, siteIds) => (partitions.length === 0 && !cleared && hears.length < 3 ? undefined : hears(partitions, cleared, siteIds)))
    } catch (error) {
      throw revive(error, 'invalid')
    }
  }

  const provide = (code: unknown, implementation: unknown, options?: unknown): void => {
    if (typeof code !== 'string') throw invalid('provide takes a standard code')
    if (typeof implementation !== 'object' || implementation === null || Array.isArray(implementation)) throw invalid('provide takes an object of functions')
    if (options !== undefined && (typeof options !== 'object' || options === null)) throw invalid('options must be an object')
    const atOnce = (options as { atOnce?: unknown } | undefined)?.atOnce
    if (atOnce !== undefined && typeof atOnce !== 'number') throw invalid('atOnce must be a number')
    const given = implementation as Record<string, unknown>
    const names = Object.keys(given)
    const functions = Object.create(null) as Record<string, (...args: unknown[]) => unknown>
    for (const name of names) {
      const member = given[name]
      if (typeof member !== 'function') throw invalid(`${name} is not a function`)
      functions[name] = member as (...args: unknown[]) => unknown
    }
    const running = new Map<number, AbortController>()
    /** The async iterables that functions returned, by the call's id: read one item at a time by `pull`, given back by `abort`. */
    const iterators = new Map<number, AsyncIterator<unknown, unknown, undefined>>()
    const release = (id: number): void => {
      iterators.delete(id)
      running.delete(id)
    }
    const codeOf = (error: unknown): string => {
      try {
        const candidate = (error as { code?: unknown } | null)?.code
        if (typeof candidate === 'string') return candidate
      } catch { /* a getter that throws is a failure like any other */ }
      return 'unavailable'
    }
    /** What a function threw, as words for the browser's log: the message of an `Error` (or the text itself), cut to the host protocol's `MAX_FAILURE_DETAIL`, which this body cannot import. Nothing for any other value. */
    const messageOf = (error: unknown): string | undefined => {
      try {
        const text = typeof error === 'string' ? error : (error as { message?: unknown } | null)?.message
        return typeof text === 'string' ? text.slice(0, 2048) : undefined
      } catch { /* a getter that throws leaves no words */ }
      return undefined
    }
    const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown, unknown, undefined> =>
      typeof value === 'object' && value !== null && typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function'
    /**
     * The row a call serves as the function is handed it. A row another integration brought carries that integration's name and origin and a `fetch` that asks the browser (`rowFetch`) to read a path of
     * that server, in the name of the call `id`; the answer arrives as data and is made a `Response` here. Nothing else of the server (no address to dial, no grant) is on the row.
     */
    const rowOf = (id: number, row: { readonly id: string, readonly own?: string, readonly endpoint?: { readonly name: string, readonly origin: string } }): unknown => {
      const { endpoint, ...rest } = row
      if (endpoint === undefined) return Object.freeze({ ...rest })
      const fetch = async (path: unknown, init?: { readonly method?: unknown, readonly headers?: unknown }): Promise<Response> => {
        let got: { readonly status: number, readonly statusText: string, readonly headers: Array<[string, string]>, readonly body: Uint8Array<ArrayBuffer> }
        try {
          if (typeof bridge.rowFetch !== 'function') throw revive({ code: 'denied', message: 'this document cannot read the server of a row' })
          got = await bridge.rowFetch(id, path, init) as typeof got
        } catch (error) {
          throw revive(error)
        }
        try {
          return new Response(got.body.byteLength === 0 || got.status === 204 || got.status === 205 || got.status === 304 ? null : got.body, { status: got.status, statusText: got.statusText, headers: got.headers })
        } catch {
          throw invalid('the answer of the server is not one a Response can be made of')
        }
      }
      return Object.freeze({ ...rest, endpoint: Object.freeze({ name: endpoint.name, origin: endpoint.origin, fetch }) })
    }
    const dispatch = async (id: number, fn: string, depth: number, deadlineAt: number, args: readonly unknown[], proof?: 'with' | 'only', row?: { readonly id: string, readonly own?: string, readonly endpoint?: { readonly name: string, readonly origin: string } }, partition?: string, siteId?: string, passedOver?: true): Promise<unknown> => {
      const controller = new AbortController()
      running.set(id, controller)
      let streaming = false
      const { mark, prove } = markOf()
      try {
        const context = Object.freeze({ depth, deadlineAt, signal: controller.signal, use: useFor(id), progress: progressFor(id), prove, ...(proof === 'with' || proof === 'only' ? { proof } : {}), ...(row === undefined ? {} : { row: rowOf(id, row) }), ...(typeof partition === 'string' ? { partition } : {}), ...(typeof siteId === 'string' ? { siteId } : {}), ...(passedOver === true ? { passedOver } : {}) })
        const value = await functions[fn]!(context, ...args)
        if (isAsyncIterable(value)) {
          const iterator = value[Symbol.asyncIterator]()
          if (controller.signal.aborted) {
            void Promise.resolve().then(async () => await iterator.return?.(undefined)).catch(() => {})
            return { ok: false, code: 'closed' }
          }
          iterators.set(id, iterator)
          streaming = true
          return { ok: true, stream: true }
        }
        return mark.proven ? { ok: true, value, proven: true, ...(mark.block === undefined ? {} : { block: mark.block }) } : { ok: true, value }
      } catch (error) {
        const message = messageOf(error)
        const declined = wasRefusal(error)
        const limited = !declined && wasLimit(error)
        const sentNothing = !declined && !limited && wasUnsent(error)
        const words = typeof error === 'object' && error !== null ? sayings.get(error) : undefined
        return { ok: false, code: declined ? 'invalid' : limited ? 'limit' : sentNothing ? 'unavailable' : codeOf(error), ...(declined ? { refused: true } : {}), ...(limited ? { limited: true } : {}), ...(sentNothing ? { unsent: true } : {}), ...(message === undefined ? {} : { message }), ...(words === undefined || !(declined || limited || sentNothing || codeOf(error) === 'unavailable') ? {} : { words }) }
      } finally {
        mark.over = true
        if (!streaming) running.delete(id)
      }
    }
    const pull = async (id: number): Promise<unknown> => {
      const iterator = iterators.get(id)
      if (iterator === undefined) return { ok: false, code: 'closed' }
      try {
        const step = await iterator.next()
        if (step.done === true) release(id)
        return { ok: true, done: step.done === true, value: step.value }
      } catch (error) {
        release(id)
        return wasRefusal(error) ? { ok: false, code: 'invalid', refused: true } : wasLimit(error) ? { ok: false, code: 'limit', limited: true } : { ok: false, code: codeOf(error) }
      }
    }
    /** The asker no longer wants the answer: the signal fires, and a stream's iterator is given back (what it yields after is dropped). */
    const abort = (id: number): void => {
      running.get(id)?.abort()
      const iterator = iterators.get(id)
      if (iterator === undefined) return
      release(id)
      void Promise.resolve().then(async () => await iterator.return?.(undefined)).catch(() => {})
    }
    try {
      bridge.provide(code, names, dispatch, abort, pull, atOnce)
    } catch (error) {
      throw revive(error, 'invalid')
    }
  }

  /** `agent.plan`, standing only in the host of an AI agent: the bridge has the member only there. The steps are read here, once, as plain text. */
  const plan = typeof bridge.plan === 'function'
    ? async (steps: unknown): Promise<void> => {
      if (!Array.isArray(steps)) throw invalid('plan takes a list of steps')
      const list: Array<{ code: string, fn: string, why: string }> = []
      try {
        for (let index = 0; index < steps.length; index++) {
          const step: unknown = steps[index]
          const given = typeof step === 'object' && step !== null && !Array.isArray(step) ? step as Record<string, unknown> : undefined
          if (given === undefined || Object.keys(given).length !== 3) throw invalid('a step holds a code, a function and a reason')
          const { code, fn, why } = given
          if (typeof code !== 'string' || typeof fn !== 'string' || typeof why !== 'string') throw invalid('a step holds a code, a function and a reason, all text')
          list.push({ code, fn, why })
        }
      } catch (error) {
        throw revive(error, 'invalid')
      }
      try {
        await bridge.plan?.(list)
      } catch (error) {
        throw revive(error)
      }
    }
    : undefined

  /** `agent.mode`, beside `plan`: it only reads the mode the person chose, and the bridge has checked the value is one of the four. */
  const mode = typeof bridge.mode === 'function'
    ? async (): Promise<string> => {
      try {
        return await bridge.mode?.() as string
      } catch (error) {
        throw revive(error)
      }
    }
    : undefined

  // `net` is present only in the host of a type that reaches the network, where integration-host-net-world.ts left it on `target` in the same
  // synchronous preload turn; taken here and removed, so no script of the page gets a turn while it is there.
  const netKey = Symbol.for('orivon.integration-net')
  const net = Reflect.getOwnPropertyDescriptor(target, netKey)?.value as object | undefined
  Reflect.deleteProperty(target, netKey)
  // `router` is left the same way, by the host of a type that reaches the network (integration-host-net-world.ts).
  const routerKey = Symbol.for('orivon.integration-router')
  const router = Reflect.getOwnPropertyDescriptor(target, routerKey)?.value as object | undefined
  Reflect.deleteProperty(target, routerKey)
  // `provideTunnel` is left the same way, by the host of a tunnel integration only.
  const tunnelKey = Symbol.for('orivon.integration-tunnel')
  const provideTunnel = Reflect.getOwnPropertyDescriptor(target, tunnelKey)?.value as ((open: unknown, datagrams?: unknown) => void) | undefined
  Reflect.deleteProperty(target, tunnelKey)

  // `secrets` is left the same way, by every page host.
  const secretsKey = Symbol.for('orivon.integration-secrets')
  const secrets = Reflect.getOwnPropertyDescriptor(target, secretsKey)?.value as object | undefined
  Reflect.deleteProperty(target, secretsKey)

  // `native` is left the same way, by the page host of a declaration that names programs.
  const nativeKey = Symbol.for('orivon.integration-native')
  const native = Reflect.getOwnPropertyDescriptor(target, nativeKey)?.value as object | undefined
  Reflect.deleteProperty(target, nativeKey)

  // `testValue` is left the same way, by a page host of a test build only.
  const testValueKey = Symbol.for('orivon.integration-test-value')
  const testValue = Reflect.getOwnPropertyDescriptor(target, testValueKey)?.value as ((name?: unknown) => string | undefined) | undefined
  Reflect.deleteProperty(target, testValueKey)

  // A package's own page (`callsOnly`, src/preload/integration-gui.ts) is given the declaration's `use` and nothing else of the host's surface: no `provide`, report, refusal, secrets, sockets or tunnel.
  if (callsOnly) {
    Object.defineProperty(target, 'orivonIntegration', { value: Object.freeze({ version: 0, use: useFor(undefined) }), enumerable: true })
    return
  }
  Object.defineProperty(target, 'orivonIntegration', { value: Object.freeze({ version: 0, provide, onForget, use: useFor(undefined), condition, report, refusal, limit, unavailable, unsent, ...(secrets === undefined ? {} : { secrets }), ...(native === undefined ? {} : { native }), ...(testValue === undefined ? {} : { testValue }), ...(net === undefined ? {} : { net }), ...(router === undefined ? {} : { router }), ...(provideTunnel === undefined ? {} : { provideTunnel }), ...(plan === undefined ? {} : { agent: Object.freeze({ plan, ...(mode === undefined ? {} : { mode }) }) }) }), enumerable: true })
}
