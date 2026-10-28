import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INTEGRATION_HOST_ENTRY_ARGUMENT, INTEGRATION_HOST_PORT_CHANNEL, INTEGRATION_HOST_READY_CHANNEL } from '../../main/channels.js'

const electron = vi.hoisted(() => ({
  exposed: [] as Array<[string, unknown]>,
  sent: [] as string[],
  listeners: new Map<string, (event: { ports: unknown[] }) => void>()
}))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (name: string, value: unknown) => { electron.exposed.push([name, value]) } },
  ipcRenderer: {
    send: (channel: string) => { electron.sent.push(channel) },
    on: (channel: string, listener: (event: { ports: unknown[] }) => void) => { electron.listeners.set(channel, listener) }
  }
}))

const ENTRY = 'https://offer.example/host.html'
const original = { argv: process.argv, isMainFrame: (process as { isMainFrame?: boolean }).isMainFrame }

async function load (options: { href: string, mainFrame: boolean, argument?: string }): Promise<void> {
  vi.resetModules()
  vi.stubGlobal('location', { href: options.href })
  Object.assign(process, { isMainFrame: options.mainFrame })
  process.argv = ['electron', ...(options.argument === undefined ? [] : [options.argument])]
  await import('../integration-host.js')
}

beforeEach(() => {
  electron.exposed.length = 0
  electron.sent.length = 0
  electron.listeners.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  process.argv = original.argv
  Object.assign(process, { isMainFrame: original.isMainFrame })
})

describe('the integration host preload checks the document before it exposes anything', () => {
  it('exposes orivonIntegration and reports ready in the declared entry\'s main frame', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    expect(electron.exposed.map(([name]) => name)).toEqual(['orivonIntegration'])
    expect(electron.sent).toEqual([INTEGRATION_HOST_READY_CHANNEL])
    expect(electron.listeners.has(INTEGRATION_HOST_PORT_CHANNEL)).toBe(true)
  })

  it('exposes nothing in another document of the same origin', async () => {
    await load({ href: 'https://offer.example/other.html', mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    expect(electron.exposed).toEqual([])
    expect(electron.sent).toEqual([])
  })

  it('exposes nothing in a subframe', async () => {
    await load({ href: ENTRY, mainFrame: false, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    expect(electron.exposed).toEqual([])
  })

  it('exposes nothing when no entry was declared', async () => {
    await load({ href: ENTRY, mainFrame: true })
    expect(electron.exposed).toEqual([])
    expect(electron.sent).toEqual([])
  })

  it('keeps the port the browser delivers and reports nothing of it to the page', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    const port = { start: vi.fn(), close: vi.fn() }
    electron.listeners.get(INTEGRATION_HOST_PORT_CHANNEL)?.({ ports: [port] })
    expect(port.start).toHaveBeenCalledOnce()
    electron.listeners.get(INTEGRATION_HOST_PORT_CHANNEL)?.({ ports: [] })
    const second = { start: vi.fn(), close: vi.fn() }
    electron.listeners.get(INTEGRATION_HOST_PORT_CHANNEL)?.({ ports: [second] })
    expect(second.close).toHaveBeenCalledOnce()
    const surface = electron.exposed[0]?.[1] as Record<string, unknown>
    expect(Object.keys(surface).sort()).toEqual(['provide', 'use', 'version'])
  })
})
