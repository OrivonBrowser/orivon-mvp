import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFatalExit } from '../fatal-exit.js'

const seen = vi.hoisted(() => {
  const calls: string[] = []
  const stops: Array<() => void> = []
  const quit = async (list: ReadonlyArray<{ name: string }>): Promise<void> => {
    calls.push(`quit ${list.map((subsystem) => subsystem.name).join(',')}`)
    await new Promise<void>((resolve) => { stops.push(resolve) })
  }
  return { calls, stops, quit }
})

vi.mock('../../diagnostics/diagnostics-runner.js', () => ({ recordFatal: (kind: string, error: unknown) => { seen.calls.push(`record ${kind}: ${(error as Error).message}`) } }))
vi.mock('../../graphics/guarded-run.js', () => ({ graphicsStartAborted: () => { seen.calls.push('graphics') } }))
vi.mock('../../registry.js', () => ({ runBeforeQuit: seen.quit }))
vi.mock('../../subsystems.js', () => ({ subsystems: [{ name: 'integration-host' }, { name: 'telemetry' }, { name: 'route' }] }))

/** The module keeps the first error's stop for the life of the process, so each test loads it again. */
async function load (): Promise<typeof import('../record-fatal.js')> {
  vi.resetModules()
  return await import('../record-fatal.js')
}

beforeEach(() => {
  seen.calls.length = 0
  seen.stops.length = 0
})

describe('an error that ends the process', () => {
  it('records the error and stops the integration hosts alone, and a second error records nothing and waits on the first stop', async () => {
    const { recordFatal } = await load()
    const first = recordFatal('uncaught exception', new Error('one'))
    const second = recordFatal('unhandled promise rejection', new Error('two'))
    expect(second).toBe(first)
    expect(seen.calls).toEqual(['graphics', 'record uncaught exception: one', 'quit integration-host'])
    seen.stops[0]?.()
    await first
  })
})

describe('a critical failure that ends the start', () => {
  it('tells the person, and has the process end only once the integration hosts are stopped', async () => {
    const { endStartAtCritical } = await load()
    const exits: string[] = []
    const timers: Array<() => void> = []
    const end = createFatalExit({ exit: () => { exits.push('exit') }, later: (run) => { timers.push(run) } })
    endStartAtCritical('the broker did not start', { show: () => { seen.calls.push('box') }, end: (stopping) => { seen.calls.push('end'); end(stopping) } })
    expect(seen.calls).toEqual(['graphics', 'record critical subsystem failed: the broker did not start', 'quit integration-host', 'box', 'end'])
    expect(exits).toEqual([])
    seen.stops[0]?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(exits).toEqual(['exit'])
    timers[0]?.()
    expect(exits).toEqual(['exit'])
  })

  it('ends the process at the exit\'s own bound when the hosts never settle', async () => {
    const { endStartAtCritical } = await load()
    const exits: string[] = []
    const timers: Array<() => void> = []
    const end = createFatalExit({ exit: () => { exits.push('exit') }, later: (run) => { timers.push(run) } })
    endStartAtCritical('the route did not start', { show: () => {}, end })
    expect(exits).toEqual([])
    timers[0]?.()
    expect(exits).toEqual(['exit'])
  })
})

describe('a start that threw', () => {
  it('is recorded and stops nothing while a window is there, and stops the integration hosts once before the process ends', async () => {
    const { recordFailedStart, stopAfterFailedStart } = await load()
    recordFailedStart(new Error('no window'))
    expect(seen.calls).toEqual(['graphics', 'record a failed start: no window'])
    const stopped = stopAfterFailedStart()
    expect(stopAfterFailedStart()).toBe(stopped)
    expect(seen.calls.slice(2)).toEqual(['quit integration-host'])
    seen.stops[0]?.()
    await stopped
  })
})
