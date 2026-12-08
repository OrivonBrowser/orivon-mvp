import { describe, expect, it } from 'vitest'
import { PUBLISH_PORT_KEY, portStoreIn } from '../publish-port-store.js'
import type { PortStorage } from '../publish-port-store.js'

/** A storage that holds text, as the page's `localStorage` does. */
function memory (): PortStorage & { readonly kept: Map<string, string> } {
  const kept = new Map<string, string>()
  return { kept, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value) } }
}

describe('the port kept for a profile', () => {
  it('reads nothing before one was written, and what was written after', () => {
    const storage = memory()
    const store = portStoreIn(storage)
    expect(store.read()).toBeUndefined()
    store.write(51_234)
    expect(store.read()).toBe(51_234)
    expect(portStoreIn(storage).read()).toBe(51_234)
    expect(JSON.parse(storage.kept.get(PUBLISH_PORT_KEY) ?? '')).toEqual({ version: 1, port: 51_234 })
  })

  it.each(['not json', '[]', '{"version":2,"port":51234}', '{"version":1,"port":"51234"}', '{"version":1}', 'x'.repeat(5000)])('reads %j as no port', (text) => {
    const storage = memory()
    storage.setItem(PUBLISH_PORT_KEY, text)
    expect(portStoreIn(storage).read()).toBeUndefined()
  })

  it('writes over a value it cannot read', () => {
    const storage = memory()
    storage.setItem(PUBLISH_PORT_KEY, 'broken')
    const store = portStoreIn(storage)
    store.write(50_000)
    expect(store.read()).toBe(50_000)
  })

  it('reads nothing from a storage that throws', () => {
    const store = portStoreIn({ getItem: () => { throw new Error('blocked') }, setItem: () => {} })
    expect(store.read()).toBeUndefined()
  })
})
