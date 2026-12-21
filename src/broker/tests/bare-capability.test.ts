import { describe, expect, it } from 'vitest'
import { createBareCapability } from '../capabilities/bare.js'
import { GrantLedger } from '../grants/grant-ledger.js'
import { HandleTable } from '../handles/handles.js'
import { isCapabilityKind } from '../policy/request-grant.js'
import { APP, fakeBareHost } from './bare-worker-fakes.js'
import type { FakeBareHost } from './bare-worker-fakes.js'

// `orivon.bare`'s broker half over the real handle table and ledger, with a fake host and fake worker processes: the
// handle is filed under a grant, every end of it stops the process, and a revocation reaches it however it arises.

function setup (): { host: FakeBareHost, table: HandleTable, ledger: GrantLedger, bare: ReturnType<typeof createBareCapability> } {
  const host = fakeBareHost()
  const table = new HandleTable()
  const ledger = new GrantLedger()
  const bare = createBareCapability({ handleTable: table, ledger, canonical: (origin) => origin, host: () => host })
  return { host, table, ledger, bare }
}

async function read (stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader()
  const { value } = await reader.read()
  reader.releaseLock()
  return Buffer.from(value ?? new Uint8Array()).toString()
}

describe('orivon.bare.run', () => {
  it('starts the entry through the host with the origin the broker derived, and answers a worker handle', async () => {
    const { host, bare } = setup()

    const worker = await bare.run(APP, 'workers/main.js', ['--no-updates'], undefined)

    expect(host.starts).toEqual([{ origin: APP, entry: 'workers/main.js', args: ['--no-updates'], caller: undefined }])
    expect(worker.id).toEqual(expect.any(String))
  })

  it('carries the host\'s refusal as an OrivonError with its code and a message that names the gate', async () => {
    const { host, bare } = setup()
    host.refuse = { code: 'unavailable', gate: 'route', message: 'a proxy applies to this app' }

    await expect(bare.run(APP, 'main.js', [], undefined)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringMatching(/route gate.*a proxy applies/) })
    await expect(bare.paths(APP, undefined)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringMatching(/route gate/) })
  })

  it('refuses \'unavailable\' while the host is not running, for both calls', async () => {
    const table = new HandleTable()
    const bare = createBareCapability({ handleTable: table, ledger: new GrantLedger(), canonical: (origin) => origin, host: () => undefined })

    await expect(bare.run(APP, 'main.js', [], undefined)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringMatching(/host gate/) })
    await expect(bare.paths(APP, undefined)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('answers the real folder the host names', async () => {
    const { bare } = setup()

    await expect(bare.paths(APP, undefined)).resolves.toEqual({ root: '/data/files', separator: '/' })
  })

  it('never asks and never grants: the generic path has no door for the kind', () => {
    expect(isCapabilityKind('bare.worker')).toBe(false)
  })
})

describe('the worker handle\'s streams', () => {
  it('carries what the worker sends and what the page writes, on each of the five', async () => {
    const { host, bare } = setup()
    const worker = await bare.run(APP, 'main.js', [], undefined)
    const process = host.processes[0]!

    process.sendIpc('from-ipc')
    process.sendStdout('from-stdout')
    process.sendStderr('from-stderr')
    expect(await read(worker.readable)).toBe('from-ipc')
    expect(await read(worker.stdout)).toBe('from-stdout')
    expect(await read(worker.stderr)).toBe('from-stderr')

    const ipcWriter = worker.writable.getWriter()
    await ipcWriter.write(Buffer.from('to-ipc'))
    const stdinWriter = worker.stdin.getWriter()
    await stdinWriter.write(Buffer.from('to-stdin'))
    expect(Buffer.concat(process.received.ipc).toString()).toBe('to-ipc')
    expect(Buffer.concat(process.received.stdin).toString()).toBe('to-stdin')
  })

  it('half-closes the IPC connection from the page and leaves the readable open', async () => {
    const { host, bare } = setup()
    const worker = await bare.run(APP, 'main.js', [], undefined)
    const process = host.processes[0]!

    await worker.writable.getWriter().close()
    process.sendIpc('still answering')

    expect(await read(worker.readable)).toBe('still answering')
  })
})

describe('how a worker ends', () => {
  it('resolves exit() with the process\'s own code and signal when it ends by itself', async () => {
    const { host, bare } = setup()
    const worker = await bare.run(APP, 'main.js', [], undefined)

    host.processes[0]!.exit({ code: 3, signal: null })

    await expect(worker.exited).resolves.toEqual({ code: 3, signal: null })
  })

  it('stops the process, once, when the page closes the handle, and resolves closed', async () => {
    const { host, bare } = setup()
    const worker = await bare.run(APP, 'main.js', [], undefined)

    await worker.close()
    await worker.close()

    expect(host.processes[0]!.stopCalls).toBe(1)
    await expect(worker.closed).resolves.toBeUndefined()
    await expect(worker.exited).resolves.toEqual({ code: 0, signal: null })
  })

  it('stops the process when its page goes away (session teardown), without asking the host for a revocation', async () => {
    const { host, table, bare } = setup()
    const worker = await bare.run(APP, 'main.js', [], undefined)
    worker.closed.catch(() => {})

    await table.dropOrigin(APP)

    expect(host.processes[0]!.stopCalls).toBe(1)
    expect(host.stops).toEqual([])
  })

  it('stops the process when the app discards the IPC connection, and closed rejects \'reset\'', async () => {
    const { host, bare } = setup()
    const worker = await bare.run(APP, 'main.js', [], undefined)

    worker.abort()

    await expect(worker.closed).rejects.toMatchObject({ code: 'reset' })
    expect(host.processes[0]!.stopCalls).toBe(1)
  })

  it('kill() sends the signal while the process runs, and answers false once it has exited', async () => {
    const { host, bare } = setup()
    const worker = await bare.run(APP, 'main.js', [], undefined)

    await expect(worker.kill('SIGINT')).resolves.toBe(true)
    await expect(worker.kill()).resolves.toBe(true)
    expect(host.processes[0]!.kills).toEqual(['SIGINT', 'SIGTERM'])

    host.processes[0]!.exit()
    await worker.exited
    await expect(worker.kill('SIGKILL')).resolves.toBe(false)
  })

  it('does not treat a stop for the route, the last page or quitting as a revocation', async () => {
    const { host, bare } = setup()
    for (const reason of ['route', 'last-page', 'quit'] as const) {
      const worker = await bare.run(APP, 'main.js', [], undefined)
      host.processes.at(-1)!.beginStop(reason)
      await host.processes.at(-1)!.stop()
      await worker.close()
      await expect(worker.closed).resolves.toBeUndefined()
    }
  })
})

describe('the report\'s counts', () => {
  it('counts the open handles, and those whose process has exited while the page has not drained its streams', async () => {
    const { host, bare } = setup()
    expect(bare.counts()).toEqual({ held: 0, exitedAwaitingPage: 0 })

    const first = await bare.run(APP, 'main.js', [], undefined)
    await bare.run(APP, 'main.js', [], undefined)
    expect(bare.counts()).toEqual({ held: 2, exitedAwaitingPage: 0 })

    host.processes[0]!.exit()
    await first.exited
    expect(bare.counts()).toEqual({ held: 2, exitedAwaitingPage: 1 })

    await first.close()
    expect(bare.counts()).toEqual({ held: 1, exitedAwaitingPage: 0 })
  })
})

describe('revocation', () => {
  it('closes the handle abruptly when its grant is withdrawn, rejects closed \'revoked\', and stops the process through the host', async () => {
    const { host, table, ledger, bare } = setup()
    const grant = ledger.grant(APP, 'bare.worker', [], 0).record
    const worker = await bare.run(APP, 'main.js', [], undefined)

    await table.revoke(APP, grant.id)

    await expect(worker.closed).rejects.toMatchObject({ code: 'revoked' })
    expect(host.stops).toEqual([{ origin: APP, reason: 'revoked' }])
    expect(host.processes[0]!.stopCalls).toBe(1)
  })

  it('revokes the handle of a listed publisher\'s app when the host begins to stop it for \'revoked\' or \'unlisted\'', async () => {
    for (const reason of ['revoked', 'unlisted'] as const) {
      const { host, bare } = setup()
      const worker = await bare.run(APP, 'main.js', [], undefined)

      host.processes[0]!.beginStop(reason)

      await expect(worker.closed).rejects.toMatchObject({ code: 'revoked' })
      expect(host.stops).toEqual([{ origin: APP, reason: 'revoked' }])
    }
  })

  it('files the next worker under a fresh grant once the last one was revoked, so the app can start again', async () => {
    const { host, bare } = setup()
    const first = await bare.run(APP, 'main.js', [], undefined)
    host.processes[0]!.beginStop('unlisted')
    await expect(first.closed).rejects.toMatchObject({ code: 'revoked' })

    const second = await bare.run(APP, 'main.js', [], undefined)

    await second.close()
    await expect(second.closed).resolves.toBeUndefined()
  })

  it('revokes every worker of the origin together, and none of another origin\'s', async () => {
    const { host, bare } = setup()
    const a = await bare.run(APP, 'main.js', [], undefined)
    const b = await bare.run(APP, 'main.js', [], undefined)
    const other = await bare.run('https://other.ipns.orivon', 'main.js', [], undefined)

    host.processes[0]!.beginStop('revoked')

    await expect(a.closed).rejects.toMatchObject({ code: 'revoked' })
    await expect(b.closed).rejects.toMatchObject({ code: 'revoked' })
    let settled = false
    other.closed.then(() => { settled = true }, () => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
  })

  it('stops a process it cannot file, and refuses \'revoked\', when its grant was withdrawn while the host started it', async () => {
    const { host, table, ledger, bare } = setup()
    const grant = ledger.grant(APP, 'bare.worker', [], 0).record
    await table.revoke(APP, grant.id)

    await expect(bare.run(APP, 'main.js', [], undefined)).rejects.toMatchObject({ code: 'revoked' })

    expect(host.processes[0]!.stopCalls).toBe(1)
  })
})

describe('a page on this computer', () => {
  const PAGE = 'http://127.0.0.1:5173'

  it('has its worker filed under its session grant, so a revoke in the ledger reaches it', async () => {
    const { host, table, ledger, bare } = setup()
    const grant = ledger.grant(PAGE, 'bare.worker', [], 0).record
    const worker = await bare.run(PAGE, 'main.js', [], undefined)
    await table.revoke(PAGE, grant.id)
    await expect(worker.closed).rejects.toMatchObject({ code: 'revoked' })
    expect(host.processes[0]!.stopCalls).toBe(1)
  })

  it('is refused, and the process stopped, when the grant has gone while the worker started', async () => {
    const { host, bare } = setup()
    await expect(bare.run(PAGE, 'main.js', [], undefined)).rejects.toMatchObject({ code: 'denied', message: expect.stringMatching(/consent gate/) })
    expect(host.processes[0]!.stopCalls).toBe(1)
    expect(bare.counts().held).toBe(0)
  })
})
