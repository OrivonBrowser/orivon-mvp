import type { PageBridge } from '../bridge.js'
import type { PlatformCrx } from './types.js'

/**
 * The first script in the page: `globalThis.__crx`, which every namespace after it is built with. Like each script here it
 * travels as source text, so it uses nothing outside its own body.
 */
export function coreWorld (): void {
  const g = globalThis as any
  // A page may close off its globals (LavaMoat does): what a later call needs is taken now, here and in every script after.
  const { Array, Error, Map, Object, Promise, String, console, document } = globalThis
  // Taken now: the global is removed before the page's own code runs.
  const { call, on, off } = g.__crxBridge as PageBridge
  const chrome = g.chrome
  const runtime = chrome?.runtime
  const manifest = (runtime?.id && typeof runtime.getManifest === 'function' ? runtime.getManifest() : null) ?? {}

  const report = (run: () => void): void => {
    try {
      run()
    } catch (error) {
      console.error(error)
    }
  }

  const trailing = (args: unknown[]): ((value?: unknown) => void) | undefined =>
    typeof args[args.length - 1] === 'function' ? args.pop() as (value?: unknown) => void : undefined

  const ask = (name: string, strict: boolean) => (...args: unknown[]): Promise<unknown> => {
    const callback = trailing(args)
    const finish = (value: unknown): unknown => {
      if (callback === undefined) return value
      report(() => { callback(value) })
      return undefined
    }
    return new Promise((resolve) => { resolve(call(name, args)) }).then(finish, (error: unknown) => {
      if (strict && callback === undefined) {
        const message = String((error as { message?: unknown } | null)?.message ?? error)
        throw new Error(message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''))
      }
      console.error(error)
      return finish(undefined)
    })
  }

  const inert = (name: string, answer: unknown) => (...args: unknown[]): Promise<unknown> => {
    console.warn(`${name} is not yet implemented.`)
    const callback = trailing(args)
    if (callback !== undefined) report(() => { callback(answer) })
    return Promise.resolve(answer)
  }

  const event = (name: string): object => {
    const ids = new Map<unknown, number>()
    const rules = (): never => { throw new Error('Method not implemented.') }
    return {
      addListener (callback: (...args: unknown[]) => void): void {
        if (typeof callback !== 'function' || ids.has(callback)) return
        ids.set(callback, on(name, callback))
      },
      removeListener (callback: unknown): void {
        const id = ids.get(callback)
        if (id === undefined) return
        ids.delete(callback)
        off(id)
      },
      hasListener: (callback: unknown): boolean => ids.has(callback),
      hasListeners: (): boolean => ids.size > 0,
      getRules: rules,
      addRules: rules,
      removeRules: rules
    }
  }

  const define = (ns: string, build: (base: any) => object): void => {
    // One namespace that cannot be defined must not take the others with it.
    report(() => {
      const value = build(g.chrome[ns])
      // A member of `chrome`, not a global of the page; `Reflect` answers false where the browser's own cannot be replaced.
      if (!Reflect.defineProperty(g.chrome, ns, { value, enumerable: false, configurable: true })) {
        throw new Error(`chrome.${ns} cannot be replaced`)
      }
    })
  }

  const withLastError = (message: string, run: () => void): void => {
    const target = chrome?.runtime
    let before: PropertyDescriptor | undefined
    let set = false
    try {
      before = Object.getOwnPropertyDescriptor(target, 'lastError')
      Object.defineProperty(target, 'lastError', { value: { message }, enumerable: true, writable: true, configurable: true })
      set = true
    } catch {
      console.error('Unchecked runtime.lastError: ' + message)
    }
    try {
      report(run)
    } finally {
      if (set) {
        if (before === undefined) delete target.lastError
        // orivon:locked-global -- puts back the descriptor the browser itself had on chrome.runtime
        else Object.defineProperty(target, 'lastError', before)
      }
    }
  }

  const crx: PlatformCrx = {
    extensionId: runtime?.id,
    manifest,
    context: typeof document === 'undefined' ? 'worker' : 'page',
    declares: (permission) => [manifest.permissions, manifest.optional_permissions]
      .some((list) => Array.isArray(list) && list.includes(permission)),
    call: (name) => ask(name, true),
    loose: (name) => ask(name, false),
    inert,
    withLastError,
    event: event as PlatformCrx['event'],
    define
  }
  Object.defineProperty(g, '__crx', { value: crx, enumerable: false, configurable: true })
}
