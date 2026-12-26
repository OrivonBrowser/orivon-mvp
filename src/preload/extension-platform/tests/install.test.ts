import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ID, electronMock, inject, invoke, reset, send, sendSync } from './harness.js'

vi.mock('electron', async () => (await import('./electron-mock.js')).electronMock)

const addition = (): void => { (globalThis as any).__ran = true }
const untouched = (page: any): void => {
  expect(page.__ran).toBeUndefined()
  expect(page.__crxBridge).toBeUndefined()
  expect(page.chrome.tabs).toBeUndefined()
  expect(Object.isFrozen(page.chrome)).toBe(false)
}

beforeEach(reset)

describe('where the APIs are installed', () => {
  it('installs on an extension page and in an extension worker', () => {
    expect(inject({}, [addition]).__ran).toBe(true)
    expect(inject({ worker: true }, [addition]).__ran).toBe(true)
  })

  it.each([false, true])('gives a website\'s page or worker nothing (worker: %s)', (worker) => {
    untouched(inject({ href: 'https://example.com/', worker }, [addition]))
  })

  it('gives a sandboxed page nothing, by its opaque origin or by main\'s answer', () => {
    const g = globalThis as { self?: unknown }
    g.self = { origin: 'null' }
    untouched(inject({}, [addition]))
    delete g.self
    sendSync.mockReturnValue(true)
    untouched(inject({}, [addition]))
  })

  it('treats a throwing sandbox query as not sandboxed, and never asks for a worker', () => {
    sendSync.mockImplementation(() => { throw new Error('gone') })
    expect(inject({}, [addition]).__ran).toBe(true)
    sendSync.mockClear()
    inject({ worker: true })
    expect(sendSync).not.toHaveBeenCalled()
  })

  it('logs a failure of the whole setup and throws nothing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const expose = vi.spyOn(electronMock.contextBridge, 'exposeInMainWorld').mockImplementation(() => { throw new Error('no') })
    expect(() => inject({}, [addition])).not.toThrow()
    expect(error).toHaveBeenCalled()
    expose.mockRestore()
    error.mockRestore()
  })

  it('takes the extension id from the address, not from the page', async () => {
    const g = inject({ runtime: { id: 'b'.repeat(32) } }, [() => {
      (globalThis as any).__bridge = (globalThis as any).__crxBridge
    }])
    await g.__bridge.call('tabs.query', [{}])
    expect(invoke).toHaveBeenCalledWith('orivon-extensions:call', ID, 'tabs.query', {})
    g.__bridge.on('tabs.onCreated', () => {})
    expect(send).toHaveBeenCalledWith('orivon-extensions:listen', ID, 'tabs.onCreated')
  })

  it('refuses through the bridge what is not a name, a list or a function', async () => {
    const g = inject({}, [() => { (globalThis as any).__bridge = (globalThis as any).__crxBridge }])
    await expect(g.__bridge.call(1, [])).rejects.toThrow()
    await expect(g.__bridge.call('a', 'b')).rejects.toThrow()
    expect(g.__bridge.on({}, () => {})).toBe(0)
    expect(g.__bridge.on('a', 'b')).toBe(0)
    expect(invoke).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(Object.keys(g.__bridge)).toEqual(['call', 'on', 'off'])
  })
})
