import { describe, expect, it } from 'vitest'
import { EthReport } from '../eth-report.js'
import type { EthNow } from '../eth-report.js'

const NOW: EthNow = {
  lightClient: 'synced',
  switchedOff: false,
  hostAsleep: false,
  hostDown: false,
  checkpoint: { ok: true, checkpoint: { root: `0x${'1'.repeat(64)}`, timestamp: 0 }, source: 'fetched', ageSeconds: 7200 },
  fetchProblem: undefined,
  ownServers: { execution: false, consensus: false },
  ipfsNode: { source: 'node', state: 'off' },
  nodeDns: { ipfs: null, swarm: null }
}
const counts = (place: number, answered: number) => ({ role: 'execution' as const, place, answered, cut: 0, refused: 0, silent: 0, nameNotFound: 0, unreachable: 0 })

describe('EthReport', () => {
  it('keeps the failures, the first sync and the lead across the host sleeping', () => {
    let now = 1000
    const report = new EthReport(() => now)
    report.status({ state: 'syncing', since: 0 })
    report.status({ state: 'failed', reason: 'r', retryAt: undefined, code: 'clock-behind', clockLeadMs: 40_000 })
    now = 9000
    report.status({ state: 'synced', block: 1, at: 0 })
    const reading = report.reading({ ...NOW, hostAsleep: true })
    expect(reading.lightClient).toEqual({ state: 'asleep', failure: 'clock-behind', failedStarts: 1, msToFirstSync: 8000 })
    expect(reading.clockLeadMs).toBe(40_000)
    expect(reading.checkpoint).toEqual({ source: 'fetched', ageSeconds: 7200, problem: undefined, fetchProblem: undefined })
  })

  it('adds the counts of each host process to the ones before, with main\'s own checkpoint requests', () => {
    const report = new EthReport(() => 0)
    report.hostStarting()
    report.servers([counts(1, 2)])
    report.servers([counts(1, 3)])
    report.hostStarting()
    report.servers([counts(1, 4)])
    report.checkpointServer(2, 'silent')
    expect(report.reading(NOW).servers).toEqual([counts(1, 7), { role: 'checkpoint', place: 2, answered: 0, cut: 0, refused: 0, silent: 1, nameNotFound: 0, unreachable: 0 }])
  })

  it('counts page loads and keeps the last failure', () => {
    const report = new EthReport(() => 0)
    report.page({ type: 'eth-page', result: 'name', failure: 'not-synced', ms: 20 })
    report.page({ type: 'eth-page', result: 'opened', ms: 5 })
    expect(report.reading(NOW).pageLoads).toEqual({ opened: 1, failedAtName: 1, failedAtContent: 0, last: { at: 'name', code: 'not-synced', ms: 20 } })
  })
})

describe('EthReport, the clock', () => {
  it('keeps how old the block read is while a backup beacon server is followed, and drops it once it is not', () => {
    const report = new EthReport(() => 0)
    report.status({ state: 'synced', block: 1, at: 0, olderHeadMinutes: 7 })
    expect(report.reading(NOW).lightClient.olderHeadMinutes).toBe(7)
    report.status({ state: 'synced', block: 2, at: 0 })
    expect(report.reading(NOW).lightClient.olderHeadMinutes).toBeUndefined()
    report.status({ state: 'synced', block: 3, at: 0, olderHeadMinutes: 12 })
    report.status({ state: 'syncing', since: 0 })
    expect(report.reading(NOW).lightClient.olderHeadMinutes).toBeUndefined()
  })

  it('takes the lead the checkpoint requests measured while no light client has said one', () => {
    const report = new EthReport(() => 0)
    expect(report.reading({ ...NOW, checkpointLeadMs: 700_000 }).clockLeadMs).toBe(700_000)
    report.status({ state: 'synced', block: 1, at: 0, clockLeadMs: 90_000 })
    expect(report.reading({ ...NOW, checkpointLeadMs: 700_000 }).clockLeadMs).toBe(90_000)
  })
})
