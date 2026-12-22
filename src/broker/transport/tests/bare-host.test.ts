import { describe, expect, it, vi } from 'vitest'
import { socketReadable } from '../../adapters/socket-streams.js'
import { createMainBareHost } from '../bare-host.js'
import type { MainBareFunctions } from '../bare-host.js'
import type { BareProcess, StopReason } from '../../../main/bare/worker-host.js'
import { fakeBareProcess } from '../../tests/bare-worker-fakes.js'

// The adapter between the worker host's module functions and the broker's `BareHost`: a refusal passes through, a started
// process becomes a port whose `onStopping` is told, by the host, the moment it begins to stop the worker.

function hostProcess (): { process: BareProcess, begin: (reason: StopReason) => void, fake: ReturnType<typeof fakeBareProcess> } {
  const fake = fakeBareProcess()
  let reason: StopReason | undefined
  const listeners: Array<(why: StopReason) => void> = []
  /** The host beginning a stop: it records why, and tells its listeners before anything else happens. */
  const begin = (why: StopReason): void => {
    if (reason !== undefined) return
    reason = why
    for (const listener of listeners.splice(0)) listener(why)
  }
  const process = {
    ipc: fake.ipc, stdin: fake.stdin, stdout: fake.stdout, stderr: fake.stderr, pid: 1234, exited: fake.exited,
    kill: (signal?: NodeJS.Signals) => fake.kill(signal),
    stop: async () => { begin('released'); await fake.stop() },
    stopReason: () => reason,
    onStopping: (listener: (why: StopReason) => void) => { if (reason === undefined) listeners.push(listener); else listener(reason) }
  } satisfies BareProcess
  return { process, begin, fake }
}

function functions (answer: Awaited<ReturnType<MainBareFunctions['start']>>): MainBareFunctions & { start: ReturnType<typeof vi.fn> } {
  return {
    start: vi.fn(async () => answer),
    paths: vi.fn(async () => ({ root: '/data/files', separator: '/' as const })),
    stop: vi.fn(async () => {})
  }
}

describe('createMainBareHost', () => {
  it('passes the three calls through unchanged', async () => {
    const refusal = { code: 'denied', gate: 'consent', message: 'off' } as const
    const fns = functions(refusal)
    const host = createMainBareHost(fns)
    await expect(host.start('https://a.ipns.orivon', 'main.js', ['x'], undefined)).resolves.toBe(refusal)
    expect(fns.start).toHaveBeenCalledWith('https://a.ipns.orivon', 'main.js', ['x'], undefined, undefined)
    await expect(host.paths('https://a.ipns.orivon', undefined)).resolves.toEqual({ root: '/data/files', separator: '/' })
    await host.stop('https://a.ipns.orivon', 'revoked')
    expect(fns.stop).toHaveBeenCalledWith('https://a.ipns.orivon', 'revoked')
  })

  it('gives the host\'s start the caller\'s abandonment signal', async () => {
    const fns = functions({ code: 'denied', gate: 'consent', message: 'off' })
    const signal = new AbortController().signal

    await createMainBareHost(fns).start('https://a.ipns.orivon', 'main.js', [], undefined, signal)

    expect(fns.start).toHaveBeenCalledWith('https://a.ipns.orivon', 'main.js', [], undefined, signal)
  })

  it('hands over the worker\'s pipes marked, so a reset ends each stream', async () => {
    const { process: started, fake } = hostProcess()
    const port = await createMainBareHost(functions(started)).start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in port) throw new Error('expected a port')
    const read = socketReadable(port.stderr).getReader().read()

    fake.stderr.destroy(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))

    await expect(read).resolves.toEqual({ done: true, value: undefined })
  })

  it('tells onStopping a revocation once, as the stop begins, and never a stop the page itself asked for', async () => {
    const { process, begin } = hostProcess()
    const host = createMainBareHost(functions(process))
    const port = await host.start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in port) throw new Error('expected a port')
    const told: string[] = []

    port.onStopping((reason) => { told.push(reason) })
    expect(told).toEqual([])
    begin('unlisted')
    expect(told).toEqual(['unlisted'])
    begin('revoked')
    expect(told).toEqual(['unlisted'])
  })

  it('tells a listener that subscribes after the stop began at once, and ignores the page letting go', async () => {
    const released = hostProcess()
    const releasedPort = await createMainBareHost(functions(released.process)).start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in releasedPort) throw new Error('expected a port')
    const ignored: string[] = []
    releasedPort.onStopping((reason) => { ignored.push(reason) })
    released.begin('released')
    expect(ignored).toEqual([])

    const revoked = hostProcess()
    const revokedPort = await createMainBareHost(functions(revoked.process)).start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in revokedPort) throw new Error('expected a port')
    revoked.begin('revoked')
    const late: string[] = []
    revokedPort.onStopping((reason) => { late.push(reason) })
    expect(late).toEqual(['revoked'])
  })

  it('tells a revocation while the process is still running, though the process leaves the moment it is told', async () => {
    const { process, begin, fake } = hostProcess()
    const port = await createMainBareHost(functions(process)).start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in port) throw new Error('expected a port')
    const order: string[] = []
    port.onStopping(() => { order.push('told') })
    void port.exited.then(() => { order.push('exited') })

    begin('revoked')
    fake.exit()
    await port.exited

    expect(order).toEqual(['told', 'exited'])
  })

  it('stop() is the host\'s own stop of that one worker', async () => {
    const { process, fake } = hostProcess()
    const port = await createMainBareHost(functions(process)).start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in port) throw new Error('expected a port')

    await port.stop()

    expect(fake.stopCalls).toBe(1)
  })
})
