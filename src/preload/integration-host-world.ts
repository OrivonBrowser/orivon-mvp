// The one function handed to `contextBridge.executeInMainWorld` in an integration host. SERIALISED (Function.prototype.toString) and
// re-evaluated fresh in the main world, so every helper it needs is declared INSIDE its own body: no free variables, no imports.
// It stands `window.orivonIntegration` there. The functions the page provides are called, and the error code they throw is read,
// in this world, because the bridge copies an Error without its own properties and an AbortSignal without its prototype.
import type { HostBridge } from './integration-host-surface.js'

export function installHostApi (bridge: HostBridge, target: { orivonIntegration?: unknown } = typeof window === 'undefined' ? {} : window as unknown as { orivonIntegration?: unknown }): void {
  /** A real `Error` carrying the code, as the page would have thrown it. */
  const revive = (error: unknown, fallback = 'unavailable'): Error => {
    let code = fallback
    let message = 'the browser could not do this'
    try {
      const candidate = error as { code?: unknown, message?: unknown } | null
      if (typeof candidate?.code === 'string') code = candidate.code
      if (typeof candidate?.message === 'string') message = candidate.message
    } catch { /* a getter that throws leaves the fallback */ }
    const revived = new Error(message) as Error & { code: string }
    revived.name = 'OrivonError'
    revived.code = code
    return revived
  }
  const invalid = (message: string): Error => revive({ code: 'invalid', message })
  /**
   * A call's `progress`: hands the text and the fraction to the bridge, which cleans, cuts, paces and sends them, or drops them when the browser asked for no lines of the
   * call. It is the same function whether the browser listens or not, returns nothing and never throws, whatever it is given; only text is passed on, cut here to what
   * the bridge reads of it, so a huge string never crosses.
   */
  const progressFor = (id: number) => (detail?: unknown, fraction?: unknown): void => {
    try {
      if (typeof detail !== 'string') return
      bridge.progress(id, detail.length > 1024 ? detail.slice(0, 1024) : detail, typeof fraction === 'number' ? fraction : undefined)
    } catch { /* a line never fails the call */ }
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

  const buildHandle = (spec: { code?: unknown, functions?: unknown } | null, serving: number | undefined): unknown => {
    if (spec === null || typeof spec.code !== 'string' || !Array.isArray(spec.functions)) return null
    const code = spec.code
    const handle = Object.create(null) as Record<string, unknown>
    handle.code = code
    for (const name of spec.functions as unknown[]) {
      if (typeof name !== 'string' || !NAME.test(name) || RESERVED.includes(name)) continue
      handle[name] = async (...args: unknown[]): Promise<unknown> => {
        try {
          return await bridge.callCode(code, name, args, serving)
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
    if (options !== undefined) {
      if (typeof options !== 'object' || options === null) throw invalid('options must be an object')
      const wanted = (options as { groups?: unknown }).groups
      if (wanted !== undefined) groups = asList(wanted, 'groups')
    }
    let specs: unknown
    try {
      specs = await bridge.use(list, groups)
    } catch (error) {
      throw revive(error)
    }
    if (!Array.isArray(specs) || specs.length !== list.length) throw revive({ code: 'unavailable', message: 'the browser answered something else than was asked' })
    const handles: unknown[] = []
    for (let index = 0; index < specs.length; index++) handles.push(buildHandle(specs[index] as { code?: unknown, functions?: unknown } | null, serving))
    return single ? handles[0] : Object.freeze(handles)
  }

  const provide = (code: unknown, implementation: unknown): void => {
    if (typeof code !== 'string') throw invalid('provide takes a standard code')
    if (typeof implementation !== 'object' || implementation === null || Array.isArray(implementation)) throw invalid('provide takes an object of functions')
    const given = implementation as Record<string, unknown>
    const names = Object.keys(given)
    const functions = Object.create(null) as Record<string, (...args: unknown[]) => unknown>
    for (const name of names) {
      const member = given[name]
      if (typeof member !== 'function') throw invalid(`${name} is not a function`)
      functions[name] = member as (...args: unknown[]) => unknown
    }
    const running = new Map<number, AbortController>()
    const dispatch = async (id: number, fn: string, depth: number, deadlineAt: number, args: readonly unknown[]): Promise<unknown> => {
      const controller = new AbortController()
      running.set(id, controller)
      try {
        const context = Object.freeze({ depth, deadlineAt, signal: controller.signal, use: useFor(id), progress: progressFor(id) })
        const value = await functions[fn]!(context, ...args)
        return { ok: true, value }
      } catch (error) {
        let code = 'unavailable'
        try {
          const candidate = (error as { code?: unknown } | null)?.code
          if (typeof candidate === 'string') code = candidate
        } catch { /* a getter that throws is a failure like any other */ }
        return { ok: false, code }
      } finally {
        running.delete(id)
      }
    }
    try {
      bridge.provide(code, names, dispatch, (id) => { running.get(id)?.abort() })
    } catch (error) {
      throw revive(error, 'invalid')
    }
  }

  // `net` is present only in the host of a type that reaches the network, where integration-host-net-world.ts left it on `target` in the same
  // synchronous preload turn; taken here and removed, so no script of the page gets a turn while it is there.
  const netKey = Symbol.for('orivon.integration-net')
  const net = Reflect.getOwnPropertyDescriptor(target, netKey)?.value as object | undefined
  Reflect.deleteProperty(target, netKey)
  // `provideTunnel` is left the same way, by the host of a tunnel integration only.
  const tunnelKey = Symbol.for('orivon.integration-tunnel')
  const provideTunnel = Reflect.getOwnPropertyDescriptor(target, tunnelKey)?.value as ((open: unknown) => void) | undefined
  Reflect.deleteProperty(target, tunnelKey)

  Object.defineProperty(target, 'orivonIntegration', { value: Object.freeze({ version: 0, provide, use: useFor(undefined), ...(net === undefined ? {} : { net }), ...(provideTunnel === undefined ? {} : { provideTunnel }) }), enumerable: true })
}
