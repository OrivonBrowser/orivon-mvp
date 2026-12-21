// installOrivon's `orivon.bare` (provisional): `versions` a plain frozen value, `run` building the worker's five web streams
// over four stream bridges the way a socket's are built, and `closed`, `exit`, `kill` and `close` as the bridge gives them.
// The bridge's own state machine is ports/tests/bare-worker.test.ts's.

import { describe, expect, it, vi } from 'vitest'
import { installOrivon } from '../main-world-socket.js'
import type { MainWorldBareWorkerBridge } from '../main-world-bridges.js'
import { LIMITS, asPage, fakeBridge, fakeSocketBridgeResult, tick } from './main-world-socket.test-helpers.js'

type Stream = ReturnType<typeof fakeSocketBridgeResult>
type Worker = Record<string, unknown> & { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array>, stdin: WritableStream<Uint8Array>, stdout: ReadableStream<Uint8Array>, stderr: ReadableStream<Uint8Array>, closed: Promise<void>, close: () => Promise<void>, kill: (signal?: string) => Promise<boolean>, exit: () => Promise<unknown> }
type Page = { bare: { versions: unknown, run: (entry: string, args?: readonly string[]) => Promise<Worker>, paths: () => Promise<unknown> } }

function fakeWorkerBridge (overrides: Partial<MainWorldBareWorkerBridge> = {}): { bridge: MainWorldBareWorkerBridge, streams: { ipc: Stream, stdin: Stream, stdout: Stream, stderr: Stream } } {
  const streams = { ipc: fakeSocketBridgeResult(), stdin: fakeSocketBridgeResult(), stdout: fakeSocketBridgeResult(), stderr: fakeSocketBridgeResult() }
  const bridge: MainWorldBareWorkerBridge = {
    id: 'w1', ...streams, closed: new Promise<void>(() => {}), close: async () => {}, kill: async () => true, exit: async () => ({ code: 0, signal: null }), ...overrides
  }
  return { bridge, streams }
}

function target (bareVersions: { bare: string } | null = { bare: '1.40.2' }, bareRun: (entry: string, args?: readonly string[]) => Promise<MainWorldBareWorkerBridge> = async () => fakeWorkerBridge().bridge): { page: Page, bareRun: ReturnType<typeof vi.fn>, barePaths: ReturnType<typeof vi.fn>, placed: Record<string, unknown> } {
  const run = vi.fn(bareRun)
  const barePaths = vi.fn(async () => ({ root: '/data/files', separator: '/' as const }))
  const placed: Record<string, unknown> = {}
  installOrivon({ ...fakeBridge(fakeSocketBridgeResult()), bareVersions, bareRun: run, barePaths }, LIMITS, placed)
  return { page: asPage(placed.orivon) as unknown as Page, bareRun: run, barePaths, placed }
}

describe('installOrivon -- orivon.bare', () => {
  it('has versions as a plain frozen value, or null where no runtime is pinned', () => {
    const { page, placed } = target({ bare: '1.40.2' })

    expect(page.bare.versions).toEqual({ bare: '1.40.2' })
    // `asPage` copies the namespaces, so the freeze is read off the installed object itself.
    expect(Object.isFrozen((placed.orivon as { bare: { versions: object } }).bare.versions)).toBe(true)
    expect(target(null).page.bare.versions).toBeNull()
  })

  it('is frozen, with exactly versions, run and paths', () => {
    const { placed } = target()
    const bare = (placed.orivon as { bare: object }).bare

    expect(Object.keys(bare).sort()).toEqual(['paths', 'run', 'versions'])
    expect(Object.isFrozen(bare)).toBe(true)
  })

  it('hands the entry and the arguments to the bridge as the page gave them', async () => {
    const { page, bareRun } = target()

    await page.bare.run('workers/main.js', ['--no-updates'])

    expect(bareRun).toHaveBeenCalledExactlyOnceWith('workers/main.js', ['--no-updates'])
  })

  it('answers the real paths the host names', async () => {
    const { page, barePaths } = target()

    await expect(page.bare.paths()).resolves.toEqual({ root: '/data/files', separator: '/' })
    expect(barePaths).toHaveBeenCalledOnce()
  })

  it('refuses a call it cannot attribute to the page\'s own script, as every other member does', async () => {
    const { placed } = target()

    await expect((placed.orivon as unknown as Page).bare.run('main.js')).rejects.toMatchObject({ code: 'denied' })
    await expect((placed.orivon as unknown as Page).bare.paths()).rejects.toMatchObject({ code: 'denied' })
  })

  it('rebuilds a refusal as a real Error that keeps the gate\'s code', async () => {
    const { page } = target(undefined, async () => { throw { name: 'OrivonError', message: 'the consent gate refused: off', code: 'denied' } })

    const refused = await page.bare.run('main.js').catch((error: unknown) => error)

    expect(refused).toBeInstanceOf(Error)
    expect(refused).toMatchObject({ code: 'denied', message: 'the consent gate refused: off' })
  })
})

describe('the worker handle', () => {
  it('has its five streams, closed, and the id, frozen, and exit, kill and close as functions', async () => {
    const { page } = target()

    const worker = await page.bare.run('main.js')

    expect(worker.id).toBe('w1')
    expect(worker.readable).toBeInstanceOf(ReadableStream)
    expect(worker.writable).toBeInstanceOf(WritableStream)
    expect(worker.stdin).toBeInstanceOf(WritableStream)
    expect(worker.stdout).toBeInstanceOf(ReadableStream)
    expect(worker.stderr).toBeInstanceOf(ReadableStream)
    expect(worker.closed).toBeInstanceOf(Promise)
    expect(typeof worker.exit).toBe('function')
    expect(typeof worker.kill).toBe('function')
    expect(typeof worker.close).toBe('function')
    expect(Object.isFrozen(worker)).toBe(true)
  })

  it('reads each readable stream from its own stream bridge', async () => {
    const { bridge, streams } = fakeWorkerBridge()
    const { page } = target(undefined, async () => bridge)
    const worker = await page.bare.run('main.js')
    const readers = { ipc: worker.readable.getReader(), stdout: worker.stdout.getReader(), stderr: worker.stderr.getReader() }

    streams.ipc.emitData(new Uint8Array([1]))
    streams.stdout.emitData(new Uint8Array([2]))
    streams.stderr.emitData(new Uint8Array([3]))

    expect((await readers.ipc.read()).value).toEqual(new Uint8Array([1]))
    expect((await readers.stdout.read()).value).toEqual(new Uint8Array([2]))
    expect((await readers.stderr.read()).value).toEqual(new Uint8Array([3]))
  })

  it('credits the bytes a cancelled stream still held, so the worker\'s output is read to its end', async () => {
    const { bridge, streams } = fakeWorkerBridge()
    const { page } = target(undefined, async () => bridge)
    const worker = await page.bare.run('main.js')
    streams.stdout.emitData(new Uint8Array(LIMITS.readWindowBytes))
    await tick()

    await worker.stdout.cancel()

    expect(streams.stdout.reportConsumedCalls.reduce((sum, bytes) => sum + bytes, 0)).toBe(LIMITS.readWindowBytes)
  })

  it('writes the IPC and stdin streams to their own stream bridges, and half-closes each separately', async () => {
    const { bridge, streams } = fakeWorkerBridge()
    const { page } = target(undefined, async () => bridge)
    const worker = await page.bare.run('main.js')
    const ipcWriter = worker.writable.getWriter()
    const stdinWriter = worker.stdin.getWriter()

    const ipcWrite = ipcWriter.write(new Uint8Array([7]))
    const stdinWrite = stdinWriter.write(new Uint8Array([8]))
    await tick()
    streams.ipc.writeCalls[0]!.resolve()
    streams.stdin.writeCalls[0]!.resolve()
    await Promise.all([ipcWrite, stdinWrite])
    await stdinWriter.close()

    expect(streams.ipc.written).toEqual([new Uint8Array([7])])
    expect(streams.stdin.written).toEqual([new Uint8Array([8])])
    expect(streams.stdin.endWriteCalls).toBe(1)
    expect(streams.ipc.endWriteCalls).toBe(0)
  })

  it('errors every stream when a readable ends abruptly, as a socket\'s do', async () => {
    const { bridge, streams } = fakeWorkerBridge()
    const { page } = target(undefined, async () => bridge)
    const worker = await page.bare.run('main.js')
    const reading = worker.readable.getReader().read()

    streams.ipc.emitReadEnd('revoked')

    await expect(reading).rejects.toMatchObject({ code: 'revoked' })
    await expect(worker.writable.getWriter().write(new Uint8Array([1]))).rejects.toMatchObject({ code: 'revoked' })
  })

  it('shows the bridge\'s closed to the page, a rejection as a real Error', async () => {
    let reject: (error: unknown) => void = () => {}
    const closed = new Promise<void>((_resolve, rejectClosed) => { reject = rejectClosed })
    const { page } = target(undefined, async () => fakeWorkerBridge({ closed }).bridge)
    const worker = await page.bare.run('main.js')

    reject({ name: 'OrivonError', message: 'revoked', code: 'revoked' })

    await expect(worker.closed).rejects.toMatchObject({ code: 'revoked' })
    await expect(worker.closed).rejects.toBeInstanceOf(Error)
  })

  it('answers exit() and kill() from the bridge, and close() through it', async () => {
    const close = vi.fn(async () => {})
    const kill = vi.fn(async () => true)
    const { page } = target(undefined, async () => fakeWorkerBridge({ close, kill, exit: async () => ({ code: null, signal: 'SIGTERM' }) }).bridge)
    const worker = await page.bare.run('main.js')

    await expect(worker.exit()).resolves.toEqual({ code: null, signal: 'SIGTERM' })
    await expect(worker.kill('SIGINT')).resolves.toBe(true)
    await worker.close()

    expect(kill).toHaveBeenCalledWith('SIGINT')
    expect(close).toHaveBeenCalledOnce()
  })
})
