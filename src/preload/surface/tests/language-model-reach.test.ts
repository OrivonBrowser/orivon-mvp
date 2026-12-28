// What a page can reach through `LanguageModel`: nothing of the isolated world's. The page-facing half is handed the core, and everything the core hands
// back, and keeps them in a closure; this walks every object a page can get hold of, by every route a script has (own properties, accessors, prototypes,
// the objects a call returns, the errors it throws), and fails if one of them is the core, a function of it, a handle or a reply it gave, or the
// page-caller slot. A second test lets the page replace the natives the half calls, and checks none of them is handed anything private.
import { describe, expect, it } from 'vitest'
import { refusal, world } from './language-model-support.js'
import { SLOT, pageWith } from './language-model-page.js'
import type { Session } from './language-model-page.js'
import type { LanguageModelCore } from '../language-model-wire.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

/** The core, with every object it hands out remembered, so a page that reached one could be found out. */
function recording (): { wrap: (core: LanguageModelCore) => LanguageModelCore, private: Set<unknown> } {
  const held = new Set<unknown>()
  const note = <T>(value: T): T => { if (typeof value === 'object' && value !== null) { held.add(value); for (const inner of Object.values(value)) if (typeof inner === 'object' && inner !== null || typeof inner === 'function') held.add(inner) } return value }
  return {
    private: held,
    wrap: (core) => {
      const wrapped: Record<string, unknown> = {}
      for (const [name, member] of Object.entries(core)) {
        const fn = member as (...args: unknown[]) => unknown
        wrapped[name] = (...args: unknown[]) => {
          const result = fn(...args)
          if (result instanceof Promise) return result.then(note)
          return note(result)
        }
        held.add(wrapped[name])
      }
      held.add(wrapped)
      return wrapped as unknown as LanguageModelCore
    }
  }
}

const NATIVES = new Set<unknown>([Object.prototype, Function.prototype, Array.prototype, Promise.prototype, Error.prototype, TypeError.prototype, EventTarget.prototype, Event.prototype, ReadableStream.prototype, DOMException.prototype, Symbol.prototype, String.prototype, Number.prototype, Uint8Array.prototype, Map.prototype, Set.prototype, WeakMap.prototype])

/** Every object reachable from `roots` by own properties (data, getters and setters) and prototypes, not descending into the platform's own. */
function reachable (roots: readonly unknown[]): Set<unknown> {
  const seen = new Set<unknown>()
  const queue = [...roots]
  while (queue.length > 0) {
    const value = queue.pop()
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null || seen.has(value) || NATIVES.has(value)) continue
    seen.add(value)
    if (typeof value === 'function' && /\[native code\]/.test(Function.prototype.toString.call(value)) && !(value as { name?: string }).name?.includes('LanguageModel')) continue
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined) continue
      queue.push(descriptor.value, descriptor.get, descriptor.set)
    }
    queue.push(Object.getPrototypeOf(value))
  }
  return seen
}

describe('what a page can reach through LanguageModel', () => {
  it('holds none of the core, what it handed back or the page-caller slot, by any route', async () => {
    const book = recording()
    const page = pageWith({ wrap: book.wrap, w: world({ held: true }) })
    const { LanguageModel, w } = page
    const roots: unknown[] = [LanguageModel, page.target['LanguageModel']]
    const session: Session = await LanguageModel.create({ initialPrompts: [{ role: 'system', content: 'Be brief.' }], monitor: (target: EventTarget) => { roots.push(target) } })
    roots.push(session, await session.clone())
    const stream = session.promptStreaming('hi')
    const reader = stream.getReader()
    roots.push(stream, reader, (await reader.read()).value)
    await reader.cancel()
    roots.push(await session.prompt([{ role: 'user', content: [{ type: 'text', value: 'see' }, { type: 'image', value: new Blob([PNG]) }] }]))
    const events: Event[] = []
    session.oncontextoverflow = (event) => { events.push(event) }
    roots.push(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(session), 'oncontextoverflow'))
    for (const options of [{ expectedInputs: [{ type: 'audio' }] }, { initialPrompts: 'x' }, { signal: 3 }]) {
      try { await LanguageModel.create(options) } catch (error) { roots.push(error) }
    }
    w.scripts = [{ items: [refusal('limit', 'the daily budget for this is spent', 'budget') as unknown as Error] }]
    try { await session.prompt('over') } catch (error) { roots.push(error) }
    try { await session.measureInputUsage('x'.repeat(1_000_000)) } catch (error) { roots.push(error) }
    session.destroy()
    try { await session.prompt('gone') } catch (error) { roots.push(error) }

    const slot = page.target[SLOT]
    const privateObjects = new Set<unknown>([...book.private, page.core, slot, (slot as { callerIsPage: unknown }).callerIsPage, w.core])
    const found = [...reachable(roots)].filter((value) => privateObjects.has(value))
    expect(found).toEqual([])
    expect(reachable(roots).size, 'the walk reached the interface and its sessions').toBeGreaterThan(20)
  })

  it('hands no private object to a native the page replaced after the install', async () => {
    const book = recording()
    const page = pageWith({ wrap: book.wrap, w: world({ held: true }) })
    const seen: unknown[] = []
    const originals = {
      get: WeakMap.prototype.get, set: WeakMap.prototype.set, apply: Reflect.apply, call: Function.prototype.call, bind: Function.prototype.bind,
      defineProperty: Object.defineProperty, from: Array.from, then: Promise.prototype.then
    }
    const spy = <F extends (...args: never[]) => unknown>(original: F): F => (function (this: unknown, ...args: unknown[]) { seen.push(this, ...args); return (original as unknown as (...inner: unknown[]) => unknown).apply(this, args) }) as unknown as F
    try {
      WeakMap.prototype.get = spy(originals.get)
      WeakMap.prototype.set = spy(originals.set)
      Reflect.apply = spy(originals.apply)
      Object.defineProperty = spy(originals.defineProperty)
      Array.from = spy(originals.from)
      Promise.prototype.then = spy(originals.then)
      const session = await page.LanguageModel.create({ initialPrompts: [{ role: 'user', content: 'x' }] })
      await session.prompt('hi')
      for await (const piece of session.promptStreaming('again')) void piece
      await session.append('more')
      await (await session.clone()).measureInputUsage('x')
      session.destroy()
    } finally {
      WeakMap.prototype.get = originals.get
      WeakMap.prototype.set = originals.set
      Reflect.apply = originals.apply
      Object.defineProperty = originals.defineProperty
      Array.from = originals.from
      Promise.prototype.then = originals.then
    }
    const slot = page.target[SLOT]
    const privateObjects = new Set<unknown>([...book.private, page.core, slot, (slot as { callerIsPage: unknown }).callerIsPage])
    expect(seen.filter((value) => privateObjects.has(value))).toEqual([])
    const sessionState = seen.filter((value) => typeof value === 'object' && value !== null && 'quota' in (value as object) && 'handler' in (value as object))
    expect(sessionState, 'a session\'s state was not given to a replaced native').toEqual([])
  })
})
