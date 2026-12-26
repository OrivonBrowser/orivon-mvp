import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ID, inject, invoke, reset } from './harness.js'

vi.mock('electron', async () => (await import('./electron-mock.js')).electronMock)

const CALL = 'orivon-extensions:call'
const refusal = (words: string): Error => new Error(`Error invoking remote method '${CALL}': Error: ${words}`)

beforeEach(reset)

describe('the additions', () => {
  it('run after the platform\'s namespaces and before the lock, with __crx and the bridge in reach', () => {
    const addition = (): void => {
      const g = globalThis as any
      const crx = g.__crx
      g.__seen = [typeof crx, typeof g.__crxBridge, Object.isFrozen(g.chrome), typeof g.chrome.tabs, crx.extensionId.length, crx.context]
      crx.define('orivonNs', (base: unknown) => ({ base: base === undefined, perm: crx.declares('history'), granted: crx.declares('tabs') }))
    }
    const g = inject({ manifest: { manifest_version: 3, permissions: ['tabs'], optional_permissions: ['history'] } }, [addition])
    expect(g.__seen).toEqual(['object', 'object', false, 'object', 32, 'page'])
    expect(g.chrome.orivonNs).toEqual({ base: true, perm: true, granted: true })
    expect(Object.keys(g.chrome)).not.toContain('orivonNs')
  })

  it('see a worker as the context of a realm without a document', () => {
    const g = inject({ worker: true }, [() => { (globalThis as any).__seen = (globalThis as any).__crx.context }])
    expect(g.__seen).toBe('worker')
  })

  it('that throws does not stop the others or the lock', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const g = inject({}, [
      () => { throw new Error('boom') },
      () => { (globalThis as any).__ran = true }
    ])
    expect(g.__ran).toBe(true)
    expect(g.__crx).toBeUndefined()
    expect(Object.isFrozen(g.chrome)).toBe(true)
    error.mockRestore()
  })
})

describe('the closing step', () => {
  it('removes __crx and the bridge, locks chrome and freezes it', () => {
    const g = inject()
    expect(g.__crx).toBeUndefined()
    expect(g.__crxBridge).toBeUndefined()
    expect(Object.isFrozen(g.chrome)).toBe(true)
    expect(Object.getOwnPropertyDescriptor(g, 'chrome')).toMatchObject({ configurable: false, writable: false })
  })

  it('gives browser every member of chrome as the same object, skipping what cannot be set', () => {
    const browser = Object.defineProperties({} as Record<string, unknown>, { tabs: { value: 'fixed' } })
    const g = inject({ globals: { browser } })
    expect(g.browser.runtime).toBe(g.chrome.runtime)
    expect(g.browser.windows).toBe(g.chrome.windows)
    expect(g.browser.tabs).toBe('fixed')
    expect(Object.keys(g.browser)).toEqual([])
    expect(Object.isFrozen(g.chrome)).toBe(true)
  })

  it.each(['devtools.html', './devtools.html', '/devtools.html'])('keeps chrome open on the devtools page written as %s', (page) => {
    const g = inject({ manifest: { manifest_version: 3, devtools_page: page }, path: '/devtools.html' })
    expect(Object.isFrozen(g.chrome)).toBe(false)
    expect(g.__crx).toBeUndefined()
    g.chrome.devtools = { panels: {} }
    expect(typeof g.chrome.devtools).toBe('object')
  })

  it.each(['/popup.html', '/x-devtools.html'])('freezes %s of an extension with a devtools page', (path) => {
    const g = inject({ manifest: { manifest_version: 3, devtools_page: 'devtools.html' }, path })
    expect(Object.isFrozen(g.chrome)).toBe(true)
  })
})

describe('__crx.call is strict', () => {
  const callFrom = (): any => inject({}, [() => { (globalThis as any).__call = (globalThis as any).__crx.call('history.search') }])

  it('rejects with the handler message, the IPC prefix removed', async () => {
    invoke.mockRejectedValue(refusal('history.search needs a query'))
    await expect(callFrom().__call({})).rejects.toThrow(/^history\.search needs a query$/)
    expect(invoke).toHaveBeenCalledWith(CALL, ID, 'history.search', {})
  })

  it('resolves the handler result, sending every argument as given', async () => {
    invoke.mockResolvedValue([1, 2])
    await expect(callFrom().__call(undefined, 2)).resolves.toEqual([1, 2])
    expect(invoke).toHaveBeenCalledWith(CALL, ID, 'history.search', undefined, 2)
  })

  it('with a trailing callback logs the error and calls back undefined, never rejecting', async () => {
    invoke.mockRejectedValue(refusal('nope'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const callback = vi.fn()
    await expect(callFrom().__call({}, callback)).resolves.toBeUndefined()
    expect(callback).toHaveBeenCalledWith(undefined)
    expect(error).toHaveBeenCalled()
    expect(invoke).toHaveBeenCalledWith(CALL, ID, 'history.search', {})
    error.mockRestore()
  })
})

describe('an ordinary call', () => {
  it('resolves undefined on an error, with or without a callback', async () => {
    invoke.mockRejectedValue(refusal('x'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const g = inject()
    await expect(g.chrome.tabs.query({})).resolves.toBeUndefined()
    const callback = vi.fn()
    await g.chrome.tabs.query({}, callback)
    expect(callback).toHaveBeenCalledWith(undefined)
    expect(g.chrome.runtime.lastError).toBeUndefined()
    error.mockRestore()
  })

  it('gives the result to the callback and resolves undefined', async () => {
    invoke.mockResolvedValue([{ id: 1 }])
    const g = inject()
    const callback = vi.fn()
    await expect(g.chrome.tabs.query({}, callback)).resolves.toBeUndefined()
    expect(callback).toHaveBeenCalledWith([{ id: 1 }])
  })
})
