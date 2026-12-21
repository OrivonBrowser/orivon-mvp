import { describe, expect, it, vi } from 'vitest'
import { createMainBareHost } from '../bare-host.js'
import type { MainBareFunctions } from '../bare-host.js'
import type { BareProcess, StopReason } from '../../../main/bare/worker-host.js'
import { fakeBareProcess } from '../../tests/bare-worker-fakes.js'

// The adapter between the worker host's module functions and the broker's `BareHost`: a refusal passes through, a started
// process becomes a port whose `onStopping` is told as soon as the host records why it began to stop the worker.

function hostProcess (): { process: BareProcess, stopReason: { value: StopReason | undefined }, fake: ReturnType<typeof fakeBareProcess> } {
  const fake = fakeBareProcess()
  const stopReason: { value: StopReason | undefined } = { value: undefined }
  const process = {
    ipc: fake.ipc, stdin: fake.stdin, stdout: fake.stdout, stderr: fake.stderr, pid: 1234, exited: fake.exited,
    kill: (signal?: NodeJS.Signals) => fake.kill(signal),
    stop: async () => { stopReason.value ??= 'released'; await fake.stop() },
    stopReason: () => stopReason.value
  } satisfies BareProcess
  return { process, stopReason, fake }
}

function functions (answer: Awaited<ReturnType<MainBareFunctions['start']>>): MainBareFunctions & { start: ReturnType<typeof vi.fn> } {
  return {
    start: vi.fn(async () => answer),
    paths: vi.fn(async () => ({ root: '/data/files', separator: '/' as const })),
    stop: vi.fn(async () => {})
  }
}

async function until (condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
}

describe('createMainBareHost', () => {
  it('passes the three calls through unchanged', async () => {
    const refusal = { code: 'denied', gate: 'consent', message: 'off' } as const
    const fns = functions(refusal)
    const host = createMainBareHost(fns, 5)

    await expect(host.start('https://a.ipns.orivon', 'main.js', ['x'], undefined)).resolves.toBe(refusal)
    expect(fns.start).toHaveBeenCalledWith('https://a.ipns.orivon', 'main.js', ['x'], undefined)
    await expect(host.paths('https://a.ipns.orivon', undefined)).resolves.toEqual({ root: '/data/files', separator: '/' })
    await host.stop('https://a.ipns.orivon', 'revoked')
    expect(fns.stop).toHaveBeenCalledWith('https://a.ipns.orivon', 'revoked')
  })

  it('tells onStopping a revocation within the watch interval, once, and never a stop the page itself asked for', async () => {
    const { process, stopReason } = hostProcess()
    const host = createMainBareHost(functions(process), 5)
    const port = await host.start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in port) throw new Error('expected a port')
    const told: string[] = []

    port.onStopping((reason) => { told.push(reason) })
    expect(told).toEqual([])
    stopReason.value = 'unlisted'
    await until(() => told.length > 0)
    stopReason.value = 'revoked'
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(told).toEqual(['unlisted'])
  })

  it('tells a listener that subscribes after the stop began at once, and ignores the page letting go', async () => {
    const { process, stopReason } = hostProcess()
    const host = createMainBareHost(functions(process), 5)
    const port = await host.start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in port) throw new Error('expected a port')
    stopReason.value = 'released'
    const released: string[] = []
    port.onStopping((reason) => { released.push(reason) })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(released).toEqual([])

    stopReason.value = 'revoked'
    await until(() => released.length > 0)
    const late: string[] = []
    port.onStopping((reason) => { late.push(reason) })

    expect(late).toEqual(['revoked'])
  })

  it('stops watching once the process has exited', async () => {
    const { process, stopReason, fake } = hostProcess()
    const host = createMainBareHost(functions(process), 5)
    const port = await host.start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in port) throw new Error('expected a port')
    const told: string[] = []
    port.onStopping((reason) => { told.push(reason) })

    fake.exit()
    await port.exited
    stopReason.value = 'revoked'
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(told).toEqual([])
  })

  it('stop() is the host\'s own stop of that one worker', async () => {
    const { process, fake } = hostProcess()
    const host = createMainBareHost(functions(process), 5)
    const port = await host.start('https://a.ipns.orivon', 'main.js', [], undefined)
    if ('gate' in port) throw new Error('expected a port')

    await port.stop()

    expect(fake.stopCalls).toBe(1)
  })
})
