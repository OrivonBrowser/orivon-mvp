import { beforeEach, describe, expect, it, vi } from 'vitest'

// surface/bare.ts through the real preload wiring with only `electron` mocked, as ./orivon-secure.test.ts does it: the
// versions the preload asks main for as the page loads, and `bare.run`'s control call, the four ports it then waits for,
// and the stop it sends when one never arrives.

const invoke = vi.fn()
const on = vi.fn()
const sendSync = vi.fn()

vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: (...args: unknown[]) => invoke(...args),
    on: (...args: unknown[]) => on(...args),
    sendSync: (...args: unknown[]) => sendSync(...args)
  },
  contextBridge: { exposeInMainWorld: vi.fn(), executeInMainWorld: undefined }
}))

const { readBareVersions, bareRunBridge, barePathsBridge } = await import('../bare.js')

// Registered once, at module load (socket-bridge.ts), by ./net.ts's one port bridge.
const portListener = on.mock.calls.find(([channel]) => channel === 'orivon:port')?.[1] as
  ((event: { ports: unknown[] }, payload: unknown) => void) | undefined

const DESCRIPTOR = { id: 'w9', streams: { ipc: 'w9', stdin: 'w9:stdin', stdout: 'w9:stdout', stderr: 'w9:stderr' } }
const ok = (result: unknown): unknown => ({ id: 'r', ok: true, result })
/** The broker holds an exit poll open until the process ends or its wait is over; answering "not yet" at once would spin the page's loop. */
const slowNotYet = async (): Promise<unknown> => { await new Promise((resolve) => setTimeout(resolve, 200)); return ok({ exited: false }) }
const rawPort = (): { postMessage: () => void, onmessage: undefined, close: () => void } => ({ postMessage: () => {}, onmessage: undefined, close: () => {} })

beforeEach(() => {
  invoke.mockReset()
  sendSync.mockReset()
})

describe('readBareVersions', () => {
  it('asks main once, over the versions channel, and passes a runtime on as a plain value', () => {
    sendSync.mockReturnValue({ bare: '1.40.2', extra: 'dropped' })

    expect(readBareVersions()).toEqual({ bare: '1.40.2' })
    expect(sendSync).toHaveBeenCalledExactlyOnceWith('orivon:bare-versions')
  })

  it('is null for no runtime, an answer of another shape, and a channel that throws', () => {
    for (const reply of [null, undefined, 'x', {}, { bare: 3 }]) {
      sendSync.mockReturnValue(reply)
      expect(readBareVersions()).toBeNull()
    }
    sendSync.mockImplementation(() => { throw new Error('no handler') })
    expect(readBareVersions()).toBeNull()
  })
})

describe('bareRunBridge', () => {
  it('sends the entry and arguments, waits for the four ports by their tags, and answers the worker bridge', async () => {
    const sent: unknown[] = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      sent.push(envelope)
      return envelope.method === 'bare.run' ? ok(DESCRIPTOR) : await slowNotYet()
    })

    const running = bareRunBridge('workers/main.js', ['--no-updates'])
    await Promise.resolve()
    for (const tag of Object.values(DESCRIPTOR.streams)) portListener?.({ ports: [rawPort()] }, { handleId: tag })
    const bridge = await running

    expect(sent[0]).toMatchObject({ method: 'bare.run', payload: { entry: 'workers/main.js', args: ['--no-updates'] } })
    expect(bridge.id).toBe('w9')
    expect(Object.keys(bridge).sort()).toEqual(['close', 'closed', 'exit', 'id', 'ipc', 'kill', 'stderr', 'stdin', 'stdout'])
  })

  it('leaves the arguments out of the payload when the page gave none', async () => {
    const sent: Array<{ method: string, payload: unknown }> = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      sent.push(envelope)
      return envelope.method === 'bare.run' ? ok({ ...DESCRIPTOR, id: 'w10', streams: { ipc: 'w10', stdin: 'w10:stdin', stdout: 'w10:stdout', stderr: 'w10:stderr' } }) : await slowNotYet()
    })

    const running = bareRunBridge('main.js')
    await Promise.resolve()
    for (const tag of ['w10', 'w10:stdin', 'w10:stdout', 'w10:stderr']) portListener?.({ ports: [rawPort()] }, { handleId: tag })
    await running

    expect(sent[0]!.payload).toEqual({ entry: 'main.js' })
  })

  it('rejects with the broker\'s refusal, code kept, and asks for no stop of a worker that never started', async () => {
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: 'the consent gate refused: off' })

    await expect(bareRunBridge('main.js')).rejects.toMatchObject({ code: 'denied', message: 'the consent gate refused: off' })

    // An earlier test's exit poll may still be waiting in the background: only this call's own traffic counts.
    const methods = invoke.mock.calls.map(([, envelope]) => (envelope as { method: string }).method).filter((method) => method !== 'bare.awaitExit')
    expect(methods).toEqual(['bare.run'])
  })
})

describe('barePathsBridge', () => {
  it('is the broker\'s bare.paths', async () => {
    invoke.mockResolvedValue(ok({ root: '/home/me/.config/orivon/app-data/h/files', separator: '/' }))

    await expect(barePathsBridge()).resolves.toEqual({ root: '/home/me/.config/orivon/app-data/h/files', separator: '/' })
    expect(invoke.mock.calls[0]![1]).toMatchObject({ method: 'bare.paths' })
  })
})
