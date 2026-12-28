import { afterEach, describe, expect, it, vi } from 'vitest'
import { startTunnel } from '../tunnel-start.js'
import type { TunnelStartDeps, TunnelWorker } from '../tunnel-start.js'
import type { FromTunnel, ToTunnel } from '../tunnel-worker.js'

type How = 'ok' | 'fail' | 'hang'

class FakeWorker implements TunnelWorker {
  onmessage: TunnelWorker['onmessage'] = null
  onerror: TunnelWorker['onerror'] = null
  readonly sent: ToTunnel[] = []
  terminated = false
  constructor (private readonly how: How) {}
  say (message: FromTunnel): void { this.onmessage?.({ data: message } as MessageEvent) }
  postMessage (message: ToTunnel): void {
    this.sent.push(message)
    if (message.type === 'start' && this.how !== 'hang') queueMicrotask(() => { this.say(this.how === 'ok' ? { type: 'ready' } : { type: 'failed', message: `gateway ${'B'.repeat(44)} refused` }) })
  }
  terminate (): void { this.terminated = true }
}

function rig (how: How[] = []) {
  const workers: FakeWorker[] = []
  let ids = 0
  let privacy = { disablePoissonTraffic: true, disableCoverTraffic: false }
  const deps: TunnelStartDeps = {
    newWorker: () => { const made = new FakeWorker(how[workers.length] ?? 'ok'); workers.push(made); return made },
    compiled: async () => ({}) as WebAssembly.Module,
    glue: '/smolmix_wasm.js',
    network: { fetch: vi.fn(), WebSocket: class {} as unknown as typeof WebSocket },
    options: () => privacy,
    newClientId: () => `id-${String(++ids)}`
  }
  const starts = (): Array<Extract<ToTunnel, { type: 'start' }>> => workers.flatMap((worker) => worker.sent.filter((each): each is Extract<ToTunnel, { type: 'start' }> => each.type === 'start'))
  return { deps, workers, starts, strongest: () => { privacy = { disablePoissonTraffic: false, disableCoverTraffic: false } } }
}

const connected = (worker: FakeWorker, id: number): void => {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  worker.say({ type: 'connected', id, readable, writable })
}

afterEach(() => { vi.useRealTimers() })

describe('bringing a tunnel up', () => {
  it('tries again with a new identity when the first gateway fails, and ends the failed Worker', async () => {
    const { deps, workers, starts } = rig(['fail'])
    await startTunnel(deps)
    expect(starts().map((each) => each.clientId)).toEqual(['id-1', 'id-2'])
    expect(workers.map((worker) => worker.terminated)).toEqual([true, false])
  })

  it('passes the level\'s options to each attempt', async () => {
    const test = rig(['fail'])
    test.strongest()
    await startTunnel(test.deps)
    expect(test.starts().map((each) => each.options)).toEqual([{ disablePoissonTraffic: false, disableCoverTraffic: false }, { disablePoissonTraffic: false, disableCoverTraffic: false }])
  })

  it('fails with the last reason after three attempts', async () => {
    const { deps, workers } = rig(['fail', 'fail', 'fail', 'ok'])
    const error = await startTunnel(deps).then(() => new Error('it started'), (failed: Error) => failed)
    expect(error.message, 'a gateway\'s key is in the client\'s words and in no error').toBe('gateway <key> refused')
    expect(workers).toHaveLength(3)
    expect(workers.every((worker) => worker.terminated)).toBe(true)
  })

  it('gives up on an attempt that is slow and starts the next, within the time each attempt is given', async () => {
    vi.useFakeTimers()
    const { deps, workers } = rig(['hang'])
    const starting = startTunnel({ ...deps, startTimeoutMs: 20_000 })
    await vi.advanceTimersByTimeAsync(19_000)
    expect(workers).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_500)
    await starting
    expect(workers).toHaveLength(2)
    expect(workers[0]?.terminated).toBe(true)
  })
})

describe('a tunnel that is up', () => {
  it('rejects a connection with the code the Worker gave', async () => {
    const { deps, workers } = rig()
    const tunnel = await startTunnel(deps)
    const opening = tunnel.connectTcp('nothing.example', 443)
    workers[0]?.say({ type: 'refused', id: 1, message: 'does not exist', code: 'notFound' })
    await expect(opening).rejects.toMatchObject({ code: 'notFound' })
  })

  it('ends the Worker, its relay, and every stream it carried, when it is disconnected', async () => {
    const { deps, workers } = rig()
    const tunnel = await startTunnel(deps)
    const opening = tunnel.connectTcp('a.example', 443)
    connected(workers[0]!, 1)
    const stream = await opening
    const reading = stream.readable.getReader().read().then(() => 'read', () => 'ended')
    const waiting = tunnel.connectTcp('b.example', 443).catch((error: unknown) => error)
    await tunnel.disconnect()
    expect(await reading).toBe('ended')
    expect(await waiting).toBeInstanceOf(Error)
    expect(workers[0]?.terminated).toBe(true)
    await expect(tunnel.connectTcp('c.example', 443)).rejects.toThrow('closed')
  })
})
