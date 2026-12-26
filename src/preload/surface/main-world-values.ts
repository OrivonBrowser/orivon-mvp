// How the installers after it read what a page or the browser handed them: own data properties only, so no getter, setter
// or prototype a page touched is run, and through built-ins saved here, before any page script. SERIALISED into the main
// world: it takes what it needs from the shared slot (./main-world-errors.ts makes it).

import type { OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfaceValues (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { defineProperty: defineOwn, getOwnPropertyDescriptor: ownDescriptor, apply: applyOwn, setPrototypeOf: setProtoOf, ownKeys } = Reflect
  const isArray = Array.isArray
  const freeze = Object.freeze
  const charCodeAtOwn = String.prototype.charCodeAt

  /** `value`'s own property `key`. A descriptor is read through its prototype chain for any field it lacks, so this one has none. */
  function ownProperty (value: object, key: PropertyKey): PropertyDescriptor | undefined {
    const descriptor = ownDescriptor(value, key)
    if (descriptor !== undefined) setProtoOf(descriptor, null)
    return descriptor
  }
  /** An own data property of `value`, read without a getter or the prototype chain. */
  function field (value: unknown, key: PropertyKey): unknown {
    return typeof value === 'object' && value !== null ? ownProperty(value, key)?.value : undefined
  }
  function setItem (list: unknown[], index: number, value: unknown): void { defineOwn(list, index, { __proto__: null, value, writable: true, enumerable: true, configurable: true } as PropertyDescriptor) }
  function setField (to: object, key: string, value: unknown): void { defineOwn(to, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true } as PropertyDescriptor) }
  /** Whether the own list `names` holds `name`, read as `field` reads, so nothing a page put on a prototype is consulted. */
  function listed (names: unknown, name: string): boolean {
    if (!isArray(names)) return false
    for (let i = 0, count = field(names, 'length') as number; i < count; i++) if (field(names, i) === name) return true
    return false
  }
  const charCodeAt = (text: string, index: number): number => applyOwn(charCodeAtOwn, text, [index]) as number

  builders.values = { ownProperty, field, setItem, setField, listed, isArray, freeze, charCodeAt, ownKeys }
}
