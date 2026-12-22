import { describe, expect, it } from 'vitest'
import { createBareCapability } from '../../../capabilities/bare.js'
import { GrantLedger } from '../../../grants/grant-ledger.js'
import { HandleTable } from '../../../handles/handles.js'
import { APP, fakeBareHost } from '../../../tests/bare-worker-fakes.js'
import type { FakeBareHost, FakeBareProcess } from '../../../tests/bare-worker-fakes.js'
import { fakePort } from '../../tests/ipc.test-helpers.js'
import { createBareWorkerRelay, tagsOf } from '../bare-worker.js'
import type { BareWorkerPorts, RegisteredBareWorker } from '../bare-worker.js'
import { createPortRegistry } from '../port-registry.js'
import type { PortRegistry } from '../port-registry.js'

// One worker's five streams over four ports: bytes both ways on each, half-close, the exit, kill, revocation, and the page
// leaving. The handle is the real one (the capability over the real handle table), the process and the ports are fakes.

type Port = ReturnType<typeof fakePort>

interface Rig {
  readonly host: FakeBareHost
  readonly process: FakeBareProcess
  readonly table: HandleTable
  readonly ports: { readonly [Stream in keyof BareWorkerPorts]: Port }
  readonly registry: PortRegistry<RegisteredBareWorker>
  readonly worker: Awaited<ReturnType<ReturnType<typeof createBareCapability>['run']>>
  readonly tags: ReturnType<typeof tagsOf>
}

async function rig (): Promise<Rig> {
  const host = fakeBareHost()
  const table = new HandleTable()
  const bare = createBareCapability({ handleTable: table, ledger: new GrantLedger(), canonical: (origin) => origin, host: () => host })
  const worker = await bare.run(APP, 'main.js', [], undefined)
  const ports = { ipc: fakePort(), stdin: fakePort(), stdout: fakePort(), stderr: fakePort() }
  const registry = createPortRegistry<RegisteredBareWorker>()
  createBareWorkerRelay({ origin: APP, worker, ports, registry, readWindowBytes: 1_000, writeWindowBytes: 1_000 })
  return { host, process: host.processes[0]!, table, ports, registry, worker, tags: tagsOf(worker.id) }
}

/** Node streams deliver on the event loop, not on microtasks: a macrotask lets a pipe's data, its end and the pump's reads all land. */
const tick = async (_times?: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 15)) }
const bytes = (text: string): Uint8Array => new Uint8Array(Buffer.from(text))
const text = (chunk: unknown): string => Buffer.from(chunk as Uint8Array).toString()
const dataOn = (port: Port): string[] => port.sent.filter((m) => (m as { kind: string }).kind === 'data').map((m) => text((m as { chunk: Uint8Array }).chunk))

describe('the four ports', () => {
  it('tags each stream\'s port with its own tag, the IPC connection under the handle id itself', async () => {
    const { tags, worker } = await rig()

    expect(tags).toEqual({ ipc: worker.id, stdin: `${worker.id}:stdin`, stdout: `${worker.id}:stdout`, stderr: `${worker.id}:stderr` })
  })

  it('relays what the worker sends on the IPC, stdout and stderr ports, each on its own', async () => {
    const { process, ports } = await rig()

    process.sendIpc('from-ipc')
    process.sendStdout('from-stdout')
    process.sendStderr('from-stderr')
    await tick()

    expect(dataOn(ports.ipc)).toEqual(['from-ipc'])
    expect(dataOn(ports.stdout)).toEqual(['from-stdout'])
    expect(dataOn(ports.stderr)).toEqual(['from-stderr'])
    expect(dataOn(ports.stdin)).toEqual([])
  })

  it('carries the page\'s writes on the IPC and stdin ports to the worker, and acknowledges them', async () => {
    const { process, ports, tags } = await rig()

    ports.ipc.emit({ kind: 'write', handleId: tags.ipc, chunk: bytes('to-ipc') })
    ports.stdin.emit({ kind: 'write', handleId: tags.stdin, chunk: bytes('to-stdin') })
    await tick()

    expect(Buffer.concat(process.received.ipc).toString()).toBe('to-ipc')
    expect(Buffer.concat(process.received.stdin).toString()).toBe('to-stdin')
    expect(ports.ipc.sent).toContainEqual({ kind: 'write-ack', handleId: tags.ipc, bytesAccepted: 6 })
    expect(ports.stdin.sent).toContainEqual({ kind: 'write-ack', handleId: tags.stdin, bytesAccepted: 8 })
  })

  it('ignores a message addressed to another stream\'s tag', async () => {
    const { process, ports, tags } = await rig()

    ports.stdin.emit({ kind: 'write', handleId: tags.ipc, chunk: bytes('wrong port') })
    await tick()

    expect(process.received.stdin).toEqual([])
  })

  it('stops reading a stream the page has no credit for, as a socket does', async () => {
    const { process, ports } = await rig()
    process.sendStdout('x'.repeat(1_000))
    await tick()
    process.sendStdout('more')
    await tick()

    expect(dataOn(ports.stdout)).toEqual(['x'.repeat(1_000)])
  })

  it('half-closes the IPC connection from the page and keeps the worker\'s reply readable', async () => {
    const { process, ports, tags } = await rig()

    ports.ipc.emit({ kind: 'write-end', handleId: tags.ipc })
    await tick()
    process.sendIpc('still answering')
    await tick()

    expect(dataOn(ports.ipc)).toEqual(['still answering'])
    expect(ports.ipc.sent.filter((m) => (m as { kind: string }).kind === 'end')).toEqual([])
  })
})

describe('how it ends', () => {
  it('ends every readable port cleanly when the process exits, releases the handle, and closes the ports', async () => {
    const { process, ports, worker, registry } = await rig()

    process.sendStdout('last words')
    process.exit({ code: 0, signal: null })
    await tick(20)

    expect(dataOn(ports.stdout)).toEqual(['last words'])
    for (const stream of ['ipc', 'stdout', 'stderr'] as const) {
      expect(ports[stream].sent.filter((m) => (m as { kind: string }).kind === 'end')).toHaveLength(1)
      expect(ports[stream].sent.at(-1)).not.toHaveProperty('code')
    }
    await expect(worker.closed).resolves.toBeUndefined()
    expect(registry.get(APP, worker.id)).toBeUndefined()
    expect(ports.ipc.isClosed()).toBe(true)
  })

  it('answers a write that arrives after the process has gone with write-failed \'closed\'', async () => {
    const { process, ports, tags } = await rig()
    // Stdout holds the whole credit window unread, so the handle is still open when the page's late write arrives.
    process.sendStdout('x'.repeat(1_000))
    await tick()
    process.exit()
    await tick()

    ports.stdin.emit({ kind: 'write', handleId: tags.stdin, chunk: bytes('too late') })

    expect(ports.stdin.sent.at(-1)).toEqual({ kind: 'write-failed', handleId: tags.stdin, code: 'closed' })
  })

  it('answers the exit once it is known, and "not yet" after the wait when the process still runs', async () => {
    const { process, registry, worker } = await rig()
    const entry = registry.get(APP, worker.id)!

    await expect(entry.awaitExit(10)).resolves.toBeUndefined()
    process.exit({ code: 7, signal: null })

    await expect(entry.awaitExit(1_000)).resolves.toEqual({ code: 7, signal: null })
  })

  it('kills by the registry entry, and closes by it with the stop sequence', async () => {
    const { process, registry, worker, ports } = await rig()
    const entry = registry.get(APP, worker.id)!

    await expect(entry.kill('SIGHUP')).resolves.toBe(true)
    await entry.close()
    await tick(20)

    expect(process.kills).toEqual(['SIGHUP'])
    expect(process.stopCalls).toBe(1)
    await expect(worker.closed).resolves.toBeUndefined()
    expect(ports.ipc.isClosed()).toBe(true)
  })

  it('releases the handle, and so stops the process, when the page closes any one port (it navigated away)', async () => {
    const { process, ports, worker } = await rig()

    ports.stderr.simulateClose()
    await tick(20)

    expect(process.stopCalls).toBe(1)
    await expect(worker.closed).resolves.toBeUndefined()
    for (const port of Object.values(ports)) expect(port.isClosed()).toBe(true)
  })
})

describe('revocation', () => {
  it('errors every stream \'revoked\' at once, stdin included, and rejects closed, while the process is still stopping', async () => {
    const { process, ports, table, worker, tags } = await rig()
    process.beginStop('unlisted')
    await tick()

    for (const stream of ['ipc', 'stdout', 'stderr'] as const) {
      expect(ports[stream].sent).toContainEqual({ kind: 'end', handleId: tags[stream], code: 'revoked' })
    }
    expect(ports.stdin.sent).toContainEqual({ kind: 'end', handleId: tags.stdin, code: 'revoked' })
    await expect(worker.closed).rejects.toMatchObject({ code: 'revoked' })
    expect(table.counts(APP).handles).toBe(0)
  })

  it('sends a write still outstanding at the revocation its own failure', async () => {
    const { process, ports, tags } = await rig()
    // A write the worker never drains: the page's write is pending when the revocation lands.
    ports.stdin.emit({ kind: 'write', handleId: tags.stdin, chunk: bytes('x'.repeat(600)) })
    process.beginStop('revoked')
    await tick(20)

    expect(ports.stdin.sent).toContainEqual({ kind: 'end', handleId: tags.stdin, code: 'revoked' })
  })
})
