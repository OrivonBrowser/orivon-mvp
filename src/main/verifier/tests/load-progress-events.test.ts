import { afterEach, describe, expect, it } from 'vitest'
import { loadReadings, setLoadReader } from '../../diagnostics/load-hook.js'
import { onLoadProgress } from '../../loading-screen/load-progress-store.js'
import type { LoadSteps } from '../../../protocols/resolution/progress.js'
import { loadProgressEvents } from '../load-progress-events.js'

afterEach(() => { setLoadReader(() => []) })

const ENDED: LoadSteps = { startedAt: 1_700_000_000_000, steps: [{ stage: 'name', by: 'ENS', label: 'Finding where wired.eth points', state: 'failed', detail: 'the light client is not synced', startedMs: 0, endedMs: 900 }], ended: 'failed' }

describe('loadProgressEvents', () => {
  it('gives the steps the host reports to the store the loading screen reads', () => {
    const { loadProgress } = loadProgressEvents()
    const heard: LoadSteps[] = []
    const off = onLoadProgress('wired.eth', 'https://wired.eth', (steps) => { heard.push(steps) })
    loadProgress?.('wired.eth', 'https://wired.eth', ENDED)
    off()
    expect(heard).toEqual([ENDED])
  })

  it('fills the report\'s reader, which then tells the load that ended in a report\'s words', () => {
    expect(loadReadings()).toEqual([])
    const { loadProgress } = loadProgressEvents()
    loadProgress?.('reported.eth', 'https://reported.eth', { ...ENDED, startedAt: ENDED.startedAt + 1 })
    expect(loadReadings()[0]).toEqual({ namespace: '.eth', outcome: 'failed', ms: 900, steps: [{ stage: 'name', by: 'ENS', state: 'failed', ms: 900 }] })
    expect(JSON.stringify(loadReadings())).not.toMatch(/reported|not synced|Finding/)
  })
})
