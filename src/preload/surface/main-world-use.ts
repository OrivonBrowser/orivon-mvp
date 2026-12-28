// `orivon.use`: asks the browser for codes and builds a handle for each it granted. Names and shapes from the main process
// are checked here again. SERIALISED into the main world: it takes what it needs from the shared slot
// (./main-world-errors.ts makes it).

import type { MainWorldBridge, OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfaceUse (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { toOrivonError, revived, callRevived, guarded, makeCodeStream } = builders
  const { ownProperty, field, setItem, listed, isArray, freeze, charCodeAt } = builders.values

  // The name rule mirrors src/standards/type-spec.ts (tests/main-world-socket-use.test.ts compares the two).
  const RESERVED_NAMES = ['then', 'catch', 'finally', 'constructor', 'prototype', 'toString', 'valueOf', 'toJSON', 'code', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__proto__']
  const MAX_ASKED = 64
  const MAX_HANDLE_FUNCTIONS = 128
  const someOwn = Array.prototype.some
  const { apply: applyOwn, defineProperty: defineOwn } = Reflect
  function isHandleName (name: unknown): name is string {
    if (typeof name !== 'string' || name.length < 1 || name.length > 64) return false
    for (let i = 0; i < name.length; i++) {
      const c = charCodeAt(name, i)
      const lower = c >= 97 && c <= 122
      if (i === 0 ? !lower : !(lower || (c >= 65 && c <= 90) || (c >= 48 && c <= 57))) return false
    }
    return !applyOwn(someOwn, RESERVED_NAMES, [(reserved: string) => reserved === name])
  }
  /** A copy of a page's list of strings, or a refusal: nothing but plain strings, at most `MAX_ASKED`, ever crosses the bridge. */
  function stringList (value: unknown, what: string): string[] {
    const length = isArray(value) ? field(value, 'length') as number : -1
    if (length < 0 || length > MAX_ASKED) throw toOrivonError('invalid', { message: `orivon.use: ${what} must be a list of at most ${MAX_ASKED} strings` })
    const copy: string[] = []
    for (let i = 0; i < length; i++) {
      const item = field(value, i)
      if (typeof item !== 'string') throw toOrivonError('invalid', { message: `orivon.use: ${what} must hold strings only` })
      setItem(copy, i, item)
    }
    return copy
  }

  function makeUse (bridge: Pick<MainWorldBridge, 'useRequest' | 'useCall' | 'useStream'>): (codes: unknown, options: unknown) => Promise<unknown> {
    /** The `CodeStream` of a function that streams, handed back at once: the bridge's closures are wrapped in the main world, where an object with `Symbol.asyncIterator` survives. A call that cannot even start fails the stream, as a failure to open it does. */
    function startStream (code: string, name: string, args: unknown[]): object {
      let source: ReturnType<typeof bridge.useStream>
      try {
        source = bridge.useStream(code, name, args)
      } catch (error) {
        source = { next: async () => await Promise.reject(error), cancel: () => {} }
      }
      return makeCodeStream({ next: async () => await callRevived(source.next()), cancel: () => { source.cancel() } }, (error) => revived(error) as Error)
    }
    /** The frozen, null-prototype handle for `code` from one `use.request` entry, or null when the entry is not exactly what was asked or holds no usable function. */
    function buildCodeHandle (code: string, spec: unknown): object | null {
      const names = field(spec, 'functions')
      if (field(spec, 'code') !== code || !isArray(names)) return null
      const streaming = field(spec, 'streams')
      const handle = { __proto__: null } as Record<string, unknown>
      defineOwn(handle, 'code', { __proto__: null, value: code, enumerable: true } as PropertyDescriptor)
      let methods = 0
      const count = field(names, 'length') as number
      for (let i = 0; i < count && methods < MAX_HANDLE_FUNCTIONS; i++) {
        const name = field(names, i)
        if (!isHandleName(name) || ownProperty(handle, name) !== undefined) continue
        const member = listed(streaming, name)
          ? guarded((...args: unknown[]) => startStream(code, name, args), true)
          : guarded(async (...args: unknown[]) => await callRevived(bridge.useCall(code, name, args)))
        defineOwn(handle, name, { __proto__: null, enumerable: true, value: member } as PropertyDescriptor)
        methods++
      }
      return methods === 0 ? null : freeze(handle)
    }
    /** `orivon.use(code | codes, { groups? })`: one `use.request`, then a handle (or null) per code in the order asked. */
    async function useCodes (codes: unknown, options: unknown): Promise<unknown> {
      const single = typeof codes === 'string'
      const asked = single ? [codes] : stringList(codes, 'codes')
      if (options !== undefined && (typeof options !== 'object' || options === null)) throw toOrivonError('invalid', { message: 'orivon.use: options must be an object' })
      const groupsDescriptor = options === undefined ? undefined : ownProperty(options, 'groups')
      if ((groupsDescriptor !== undefined && !('value' in groupsDescriptor)) || (groupsDescriptor === undefined && options !== undefined && 'groups' in (options as object))) throw toOrivonError('invalid', { message: 'orivon.use: groups must be a list of strings' })
      const groups = groupsDescriptor?.value
      const answer = await callRevived(bridge.useRequest(asked, groups === undefined ? undefined : stringList(groups, 'groups')))
      const handles: unknown[] = []
      for (let i = 0; i < asked.length; i++) setItem(handles, i, buildCodeHandle(asked[i] as string, field(answer, i)))
      return single ? handles[0] : freeze(handles)
    }
    return useCodes
  }

  builders.makeUse = makeUse
}
