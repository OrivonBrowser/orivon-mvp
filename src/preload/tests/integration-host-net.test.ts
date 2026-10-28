import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INTEGRATION_HOST_NET_CHANNEL, INTEGRATION_HOST_NET_PORT_CHANNEL } from '../../main/channels.js'

const electron = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (event: { ports?: unknown[] }, payload: unknown) => void>()
}))
vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: (...args: unknown[]) => electron.invoke(...args),
    on: (channel: string, listener: (event: { ports?: unknown[] }, payload: unknown) => void) => { electron.listeners.set(channel, listener) }
  }
}))

const { createHostNetBridge } = await import('../integration-host-net.js')

const DESCRIPTOR = { id: 'handle-1', remoteAddress: '93.184.216.34', remotePort: 443, localAddress: '10.0.0.5', localPort: 54321 }

function fakeRawPort (): { postMessage: ReturnType<typeof vi.fn>, start: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn>, onmessage: unknown, on: ReturnType<typeof vi.fn> } {
  return { postMessage: vi.fn(), start: vi.fn(), close: vi.fn(), onmessage: null, on: vi.fn() }
}

beforeEach(() => {
  electron.invoke.mockReset()
  electron.listeners.clear()
})

describe('the host\'s end of orivonIntegration.net', () => {
  it('asks on the host\'s own channel and takes each socket\'s port from the host\'s own port channel', async () => {
    electron.invoke.mockResolvedValue({ id: 'x', ok: true, result: DESCRIPTOR })
    const bridge = createHostNetBridge()

    const pending = bridge.netConnect({ host: 'esplora.example', port: 443 })
    await vi.waitFor(() => { expect(electron.invoke).toHaveBeenCalled() })
    electron.listeners.get(INTEGRATION_HOST_NET_PORT_CHANNEL)?.({ ports: [fakeRawPort()] }, { handleId: 'handle-1' })
    const socket = await pending

    const [channel, envelope] = electron.invoke.mock.calls[0] as [string, { method: string, payload: unknown }]
    expect(channel).toBe(INTEGRATION_HOST_NET_CHANNEL)
    expect(envelope).toMatchObject({ method: 'net.connect', payload: { host: 'esplora.example', port: 443 } })
    expect(socket).toMatchObject({ id: 'handle-1', remotePort: 443 })
  })

  it('listens on no channel a page\'s sockets arrive on', () => {
    createHostNetBridge()

    expect([...electron.listeners.keys()]).toEqual([INTEGRATION_HOST_NET_PORT_CHANNEL])
  })

  it('rejects with the broker\'s code when it refuses, and holds no port', async () => {
    electron.invoke.mockResolvedValue({ id: 'x', ok: false, code: 'denied', message: 'the local network is not reachable by an integration' })
    const bridge = createHostNetBridge()

    await expect(bridge.netConnect({ host: '192.168.1.1', port: 80 })).rejects.toMatchObject({ code: 'denied' })
  })

  it('releases the socket the broker counted when its port never arrives', async () => {
    vi.useFakeTimers()
    try {
      electron.invoke.mockResolvedValue({ id: 'x', ok: true, result: DESCRIPTOR })
      const bridge = createHostNetBridge()

      const pending = bridge.netConnect({ host: 'esplora.example', port: 443 })
      pending.catch(() => {})
      await vi.advanceTimersByTimeAsync(40_000)
      await expect(pending).rejects.toBeDefined()

      const methods = electron.invoke.mock.calls.map((args) => (args[1] as { method: string }).method)
      expect(methods).toEqual(['net.connect', 'net.close'])
      expect(electron.invoke.mock.calls[1]?.[1]).toMatchObject({ payload: { id: 'handle-1' } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('resolves a lookup on the same channel', async () => {
    electron.invoke.mockResolvedValue({ id: 'x', ok: true, result: [{ address: '93.184.216.34', family: 'IPv4' }] })

    expect(await createHostNetBridge().netLookup({ hostname: 'esplora.example' })).toEqual([{ address: '93.184.216.34', family: 'IPv4' }])
    expect(electron.invoke.mock.calls[0]?.[0]).toBe(INTEGRATION_HOST_NET_CHANNEL)
  })
})
