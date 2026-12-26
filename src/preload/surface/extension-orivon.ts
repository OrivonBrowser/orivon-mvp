// `window.orivon` on an extension's own page: `orivon.use` and nothing else, called as the extension (`chrome-extension://<id>`).
// The broker derives that principal from the sending frame (`extensionPrincipalOf`, broker/policy/origin.ts), so nothing here names
// who is calling. The extension holds the codes it asked for at install; a code it holds no group of resolves to null, and no
// question is asked on its page.
//
// Installed only on a page of an extension: the top frame, not a sandboxed page (an opaque origin, which gets no `chrome.*`
// either), and not a service worker (a worker is not given `orivon` yet). A website's page never meets this file, and a content
// script runs in a world where `window.orivon` does not exist.

import { contextBridge, ipcRenderer } from 'electron'
import { EXTENSION_SANDBOX_PAGE_QUERY_CHANNEL } from '../../main/channels.js'
import { LIMITS } from '../../contracts/limits.js'
import type { MainWorldCodeSpec, SurfaceBuilders } from './main-world-bridges.js'
import { installSurfaceCodeStream } from './main-world-code-stream.js'
import type { StreamSource } from './main-world-code-stream.js'
import { installSurfaceErrors } from './main-world-errors.js'
import { useCallBridge, useRequestBridge, useStreamBridge } from './use.js'

/** What crosses into the main world: the closures of `orivon.use`, as ./use.ts builds them. */
export interface ExtensionOrivonBridge {
  useRequest: (codes: readonly string[], groups?: readonly string[]) => Promise<ReadonlyArray<MainWorldCodeSpec | null>>
  useCall: (code: string, fn: string, args: readonly unknown[], onAbandon?: (listener: () => void) => void) => Promise<unknown>
  useStream: (code: string, fn: string, args: readonly unknown[]) => StreamSource
}

/**
 * The one function handed to `contextBridge.executeInMainWorld`: SERIALISED and re-evaluated in the main world, so it imports
 * nothing and declares every helper it needs inside its own body (./main-world-socket.ts's header says why). The handle logic
 * is that file's `buildCodeHandle`/`useCodes` without the caller attribution: every script on an extension's own page is the
 * extension's, and the broker, not the page, decides who is calling. `tests/extension-orivon.test.ts` holds the two to one shape.
 */
export function installExtensionOrivon (bridge: ExtensionOrivonBridge, target: { orivon?: unknown } = typeof window === 'undefined' ? {} : window as unknown as { orivon?: unknown }): void {
  'strict in the page'
  type Coded = Error & { code: string, platformCode?: string }
  // `makeCodeStream` is left in the slot by ./main-world-code-stream.ts, run just before this; the slot is taken off the page here.
  const slot = target as Record<symbol, SurfaceBuilders | undefined>
  const slotKey = Symbol.for('orivon.surface-builders')
  const makeCodeStream = slot[slotKey]?.makeCodeStream
  delete slot[slotKey]
  function toOrivonError (code: string, message: string): Coded {
    const error = new Error(message) as Coded
    error.name = 'OrivonError'
    error.code = code
    return error
  }
  function revive (error: unknown): unknown {
    if (typeof error !== 'object' || error === null) return error
    const candidate = error as { name?: unknown, message?: unknown, code?: unknown, platformCode?: unknown }
    if (typeof candidate.message !== 'string' || typeof candidate.code !== 'string') return error
    const revived = new Error(candidate.message) as Coded
    revived.name = typeof candidate.name === 'string' ? candidate.name : 'OrivonError'
    revived.code = candidate.code
    if (typeof candidate.platformCode === 'string') revived.platformCode = candidate.platformCode
    return revived
  }
  async function callRevived<T> (promise: Promise<T>): Promise<T> {
    try {
      return await promise
    } catch (error) {
      throw revive(error)
    }
  }
  /** The `CodeStream` of a function that streams, handed back at once. A call that cannot even start fails the stream. */
  function startStream (code: string, name: string, args: unknown[]): object {
    let source: StreamSource
    try {
      source = bridge.useStream(code, name, args)
    } catch (error) {
      source = { next: async () => await Promise.reject(error), cancel: () => {} }
    }
    return (makeCodeStream as NonNullable<typeof makeCodeStream>)({ next: async () => await callRevived(source.next()), cancel: () => { source.cancel() } }, (error) => revive(error) as Error)
  }

  const { defineProperty: defineOwn, getOwnPropertyDescriptor: ownDescriptor, apply: applyOwn, setPrototypeOf: setProtoOf } = Reflect
  const someOwn = Array.prototype.some
  const freezeOwn = Object.freeze
  const isArrayOwn = Array.isArray
  const charCodeAtOwn = String.prototype.charCodeAt
  const RESERVED_NAMES = ['then', 'catch', 'finally', 'constructor', 'prototype', 'toString', 'valueOf', 'toJSON', 'code', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__proto__']
  const MAX_ASKED = 64
  const MAX_HANDLE_FUNCTIONS = 128
  /** A descriptor is read through its prototype chain for any field it lacks, so every one built or replayed here has none. */
  function bare (d: PropertyDescriptor | undefined): PropertyDescriptor | undefined { if (d !== undefined) setProtoOf(d, null); return d }
  function isHandleName (name: unknown): name is string {
    if (typeof name !== 'string' || name.length < 1 || name.length > 64) return false
    for (let i = 0; i < name.length; i++) {
      const c = applyOwn(charCodeAtOwn, name, [i]) as number
      const lower = c >= 97 && c <= 122
      if (i === 0 ? !lower : !(lower || (c >= 65 && c <= 90) || (c >= 48 && c <= 57))) return false
    }
    return !applyOwn(someOwn, RESERVED_NAMES, [(reserved: string) => reserved === name])
  }
  /** An own data property of `value`, read without a getter or the prototype chain. */
  function field (value: unknown, key: PropertyKey): unknown {
    return typeof value === 'object' && value !== null ? bare(ownDescriptor(value, key))?.value : undefined
  }
  function setItem (list: unknown[], index: number, value: unknown): void { defineOwn(list, index, { __proto__: null, value, writable: true, enumerable: true, configurable: true } as PropertyDescriptor) }
  function stringList (value: unknown, what: string): string[] {
    const length = isArrayOwn(value) ? field(value, 'length') as number : -1
    if (length < 0 || length > MAX_ASKED) throw toOrivonError('invalid', `orivon.use: ${what} must be a list of at most ${MAX_ASKED} strings`)
    const copy: string[] = []
    for (let i = 0; i < length; i++) {
      const item = field(value, i)
      if (typeof item !== 'string') throw toOrivonError('invalid', `orivon.use: ${what} must hold strings only`)
      setItem(copy, i, item)
    }
    return copy
  }
  function buildCodeHandle (code: string, spec: unknown): object | null {
    const names = field(spec, 'functions')
    if (field(spec, 'code') !== code || !isArrayOwn(names)) return null
    const streaming = field(spec, 'streams')
    const handle = { __proto__: null } as Record<string, unknown>
    defineOwn(handle, 'code', { __proto__: null, value: code, enumerable: true } as PropertyDescriptor)
    let methods = 0
    const count = field(names, 'length') as number
    for (let i = 0; i < count && methods < MAX_HANDLE_FUNCTIONS; i++) {
      const name = field(names, i)
      if (!isHandleName(name) || ownDescriptor(handle, name) !== undefined) continue
      const streams = isArrayOwn(streaming) && applyOwn(someOwn, streaming, [(listed: unknown) => listed === name])
      // A function that streams is offered only as a stream: without the builder it is left out, never offered as a call that would be refused.
      if (streams && makeCodeStream === undefined) continue
      const member = streams
        ? (...args: unknown[]) => startStream(code, name, args)
        : async (...args: unknown[]) => await callRevived(bridge.useCall(code, name, args))
      defineOwn(handle, name, { __proto__: null, enumerable: true, value: member } as PropertyDescriptor)
      methods++
    }
    return methods === 0 ? null : freezeOwn(handle)
  }
  async function useCodes (codes: unknown, options: unknown): Promise<unknown> {
    const single = typeof codes === 'string'
    const asked = single ? [codes] : stringList(codes, 'codes')
    if (options !== undefined && (typeof options !== 'object' || options === null)) throw toOrivonError('invalid', 'orivon.use: options must be an object')
    const groupsDescriptor = options === undefined ? undefined : bare(ownDescriptor(options, 'groups'))
    if ((groupsDescriptor !== undefined && !('value' in groupsDescriptor)) || (groupsDescriptor === undefined && options !== undefined && 'groups' in (options as object))) throw toOrivonError('invalid', 'orivon.use: groups must be a list of strings')
    const groups = groupsDescriptor?.value
    const answer = await callRevived(bridge.useRequest(asked, groups === undefined ? undefined : stringList(groups, 'groups')))
    const handles: unknown[] = []
    for (let i = 0; i < asked.length; i++) setItem(handles, i, buildCodeHandle(asked[i] as string, field(answer, i)))
    return single ? handles[0] : freezeOwn(handles)
  }

  // Not assignable, as `window.orivon` is not on a website's page: a script could otherwise replace `use` for every other script on the page.
  Object.defineProperty(target, 'orivon', { value: freezeOwn({ version: 0, use: useCodes }), writable: false, configurable: false, enumerable: true })
}

/** Whether this preload runs in the top frame of one of an extension's own pages, which gets `orivon.use`. */
function isExtensionPage (): boolean {
  if (process.type === 'service-worker') return false
  if (location.protocol !== 'chrome-extension:' || window.parent !== window || self.origin === 'null') return false
  try {
    return ipcRenderer.sendSync(EXTENSION_SANDBOX_PAGE_QUERY_CHANNEL) !== true
  } catch {
    return false
  }
}

/** Gives an extension's own page `orivon.use`. Fail-closed: a page where it cannot be installed has no `orivon` at all. */
export function exposeExtensionOrivon (): void {
  if (!isExtensionPage() || typeof contextBridge.executeInMainWorld !== 'function') return
  try {
    for (const before of [installSurfaceErrors, installSurfaceCodeStream]) contextBridge.executeInMainWorld({ func: before, args: [LIMITS] })
    contextBridge.executeInMainWorld({ func: installExtensionOrivon, args: [{ useRequest: useRequestBridge, useCall: useCallBridge, useStream: useStreamBridge } satisfies ExtensionOrivonBridge] })
  } catch (error) {
    console.error('[orivon] orivon.use could not be installed on this extension page', error)
  }
}
