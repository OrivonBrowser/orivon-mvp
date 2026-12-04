import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadReadings, setLoadReader } from '../../diagnostics/load-hook.js'
import { onLoadProgress } from '../../loading-screen/load-progress-store.js'
import type { LoadSteps } from '../../../protocols/resolution/progress.js'
import { loadProgressEvents, stoppingLoads } from '../load-progress-events.js'
import type { ProcessEvents } from '../process-supervisor.js'

afterEach(() => { setLoadReader(() => []) })

const ENDED: LoadSteps = { startedAt: 1_700_000_000_000, steps: [{ stage: 'name', by: 'ENS', label: 'Finding where wired.eth points', state: 'failed', detail: 'the light client is not synced', startedMs: 0, endedMs: 900 }], ended: 'failed' }

describe('loadProgressEvents', () => {
  it('gives the steps the host reports to the store the loading screen reads', () => {
    const { loadProgress } = loadProgressEvents(() => [])
    const heard: LoadSteps[] = []
    const off = onLoadProgress('wired.eth', 'https://wired.eth', 'direct', (steps) => { heard.push(steps) })
    loadProgress?.('wired.eth', 'https://wired.eth', 'direct', ENDED)
    off()
    expect(heard).toEqual([ENDED])
  })

  it('fills the report\'s reader, which then tells the load that ended in a report\'s words', () => {
    expect(loadReadings()).toEqual([])
    const { loadProgress } = loadProgressEvents(() => [{ type: 'name-resolution', key: '.eth', name: "Orivon's ENS resolver", builtIn: true }])
    loadProgress?.('reported.eth', 'https://reported.eth', 'direct', { ...ENDED, startedAt: ENDED.startedAt + 1 })
    expect(loadReadings()[0]).toEqual({ namespace: '.eth', outcome: 'failed', ms: 900, steps: [{ stage: 'name', by: 'ENS', state: 'failed', ms: 900 }] })
    expect(JSON.stringify(loadReadings())).not.toMatch(/reported|not synced|Finding/)
  })
})

describe('stoppingLoads', () => {
  const GOING: LoadSteps = { startedAt: Date.now() - 2_000, steps: [{ stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content', state: 'running', startedMs: 100 }] }
  const down = (): ProcessEvents & { calls: string[] } => {
    const calls: string[] = []
    return { calls, down: (reason, restarting) => { calls.push(`down ${reason} ${String(restarting)}`) }, idle: () => { calls.push('idle') } }
  }

  it('ends the loads still going as failed when the host goes down, then tells the event it wraps', () => {
    const { loadProgress } = loadProgressEvents(() => [])
    const events = stoppingLoads(down())
    const heard: LoadSteps[] = []
    const off = onLoadProgress('crash.eth', 'https://crash.eth', 'direct', (steps) => { heard.push(steps) })
    loadProgress?.('crash.eth', 'https://crash.eth', 'direct', GOING)
    events.down('the verifier host exited', true)
    off()
    expect(heard.at(-1)).toMatchObject({ ended: 'failed', steps: [{ state: 'failed', detail: 'stopped' }] })
    expect(events.calls).toEqual(['down the verifier host exited true'])
    expect(loadReadings()[0]).toMatchObject({ outcome: 'failed' })
  })

  it('ends them when the host is put to sleep too', () => {
    const { loadProgress } = loadProgressEvents(() => [])
    const events = stoppingLoads(down())
    loadProgress?.('sleep.eth', 'https://sleep.eth', 'direct', { ...GOING, startedAt: GOING.startedAt + 1 })
    events.idle?.()
    expect(events.calls).toEqual(['idle'])
    expect(loadReadings()[0]).toMatchObject({ outcome: 'failed' })
  })

  it('keeps the other events of what it wraps', () => {
    const listening = vi.fn()
    const events = stoppingLoads({ ...down(), starting: listening })
    events.starting?.()
    expect(listening).toHaveBeenCalledTimes(1)
  })
})
