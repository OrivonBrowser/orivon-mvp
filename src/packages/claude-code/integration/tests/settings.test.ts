import { describe, expect, it } from 'vitest'
import { createSettings } from '../settings.js'

function storage (): Parameters<typeof createSettings>[0] & { readonly held: Map<string, string> } {
  const held = new Map<string, string>()
  return { held, getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value) }, removeItem: (key) => { held.delete(key) } }
}

describe('the choices of the connection', () => {
  it('start as none chosen and paying per request off, and keep what is set', () => {
    const store = storage()
    const settings = createSettings(store)
    expect([settings.model(), settings.effort(), settings.paid()]).toEqual([undefined, undefined, false])
    settings.setModel('haiku')
    settings.setEffort('low')
    settings.setPaid(true)
    expect([createSettings(store).model(), createSettings(store).effort(), createSettings(store).paid()]).toEqual(['haiku', 'low', true])
    settings.setModel(null)
    settings.setEffort(null)
    settings.setPaid(false)
    expect([...store.held.keys()]).toEqual([])
  })

  it('reads a value that is empty or too long as none, and anything but `1` as paying off', () => {
    const store = storage()
    store.held.set('model', 'x'.repeat(65)).set('effort', '').set('paid', 'true')
    const settings = createSettings(store)
    expect([settings.model(), settings.effort(), settings.paid()]).toEqual([undefined, undefined, false])
  })
})
