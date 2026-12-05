import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadReadings, setLoadReader } from '../../diagnostics/load-hook.js'
import { onLoadProgress } from '../../loading-screen/load-progress-store.js'
import type { LoadSteps } from '../../../protocols/resolution/progress.js'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { ethOnTheIntegrationPath, noNamesOnThePath, packetRowId } from '../../integrations/tests/ens-row.test-helpers.js'
import { listedRowIds, loadProgressEvents, stoppingLoads } from '../load-progress-events.js'
import type { ProcessEvents } from '../process-supervisor.js'

// A host reads as a name of `.eth` once a resolver of it is on the integration path, as the registry puts it there in a running browser.
beforeEach(ethOnTheIntegrationPath)
afterEach(() => { setLoadReader(() => []); noNamesOnThePath() })

/** A packet of a build's list, as far as the report reads one. */
const LISTED = { address: 'names.example', ids: ['resolver'] }

const ENDED: LoadSteps = { startedAt: 1_700_000_000_000, steps: [{ stage: 'name', by: "Orivon's ENS resolver", label: 'Finding where wired.eth points', state: 'failed', detail: 'the light client is not synced', startedMs: 0, endedMs: 900 }], ended: 'failed' }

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
    const { loadProgress } = loadProgressEvents(() => [{ id: 'builtin:names', type: 'name-resolution', key: '.eth', name: "Orivon's ENS resolver", builtIn: true }])
    loadProgress?.('reported.eth', 'https://reported.eth', 'direct', { ...ENDED, startedAt: ENDED.startedAt + 1 })
    expect(loadReadings()[0]).toEqual({ namespace: '.eth', outcome: 'failed', ms: 900, steps: [{ stage: 'name', by: "Orivon's ENS resolver", state: 'failed', ms: 900 }] })
    expect(JSON.stringify(loadReadings())).not.toMatch(/reported|not synced|Finding/)
  })

  it('tells the namespace and the name of a resolver a packet of the list adds, and nothing of a resolver the person added under the same key and name', () => {
    const row = { type: 'name-resolution' as const, key: '.eth', name: 'Names, as a packet words it', builtIn: false }
    const steps = (by: string, startedAt: number): LoadSteps => ({ ...ENDED, startedAt, steps: ENDED.steps.map((step) => ({ ...step, by })) })
    const listed = loadProgressEvents(() => [{ ...row, id: 'https://names.example#resolver' }], [LISTED])
    listed.loadProgress?.('listed.eth', 'https://listed.eth', 'direct', steps(row.name, ENDED.startedAt + 2))
    expect(loadReadings()[0]).toMatchObject({ namespace: '.eth', steps: [{ by: row.name }] })
    const person = loadProgressEvents(() => [{ ...row, id: 'https://mine.example#resolver' }], [LISTED])
    person.loadProgress?.('person.eth', 'https://person.eth', 'direct', steps(row.name, ENDED.startedAt + 3))
    expect(loadReadings()[0]).toMatchObject({ namespace: 'installed', steps: [{ by: 'installed' }] })
  })
})

describe('listedRowIds', () => {
  it('is `<origin>#<id>` for each id of each listing, the origin of the site its address names', () => {
    expect([...listedRowIds([{ address: 'names.example', ids: ['a', 'b'] }, { address: 'https://other.example/', ids: ['c'] }])]).toEqual(['https://names.example#a', 'https://names.example#b', 'https://other.example#c'])
  })

  it('leaves out a listing whose address is no site, and is the id of every row the build lists as the registry holds it', () => {
    expect([...listedRowIds([{ address: 'ipfs://bafy', ids: ['a'] }])]).toEqual([])
    const ids = listedRowIds(PREINSTALLED_PACKETS)
    const expected = PREINSTALLED_PACKETS.flatMap((packet) => packet.ids.map((id) => packetRowId(packet, id)))
    expect(expected.length).toBeGreaterThan(0)
    expect(expected.filter((id) => !ids.has(id))).toEqual([])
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
