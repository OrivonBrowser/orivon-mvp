import { describe, expect, it } from 'vitest'
import { PUNCH_FAILED_VALUE } from '../../node-report.js'
import { NODE_DEFAULTS } from '../../node-values.js'
import { createReporter } from '../report.js'
import type { ReporterDeps } from '../report.js'

type Mapping = ReturnType<ReporterDeps['publishing']['mapping']>

function rig (values: () => Promise<Record<string, string> | undefined> = async () => ({})) {
  const state = { keepAnnounced: true, mapping: { state: 'searching' } as Mapping, via: 'none' as 'none' | 'port' | 'punch', fellBack: 'none' as 'none' | 'symmetric-nat', accepted: true }
  const posted: Array<{ report: Record<string, unknown> }> = []
  const failedWith: string[] = []
  const timers: Array<() => void> = []
  const reporter = createReporter({
    settings: { view: () => ({ ...NODE_DEFAULTS, keepAnnounced: state.keepAnnounced }) },
    publishing: {
      mapping: () => state.mapping,
      via: () => state.via,
      fellBack: () => state.fellBack,
      punchable: () => true,
      port: () => 51234,
      settled: () => false,
      punchFailed: (cause) => { failedWith.push(cause); return true }
    },
    post: async (body) => {
      if (!state.accepted) return false
      posted.push(JSON.parse(body) as { report: Record<string, unknown> })
      return true
    },
    values,
    setTimer: (callback) => { timers.push(callback); return timers.length },
    clearTimer: () => {},
    log: () => {}
  })
  return { state, posted, failedWith, timers, reporter }
}

describe('the node page reporting to the browser', () => {
  it('says nothing before it is started, and then the settings and the reach it holds', async () => {
    const { posted, reporter } = rig()
    await reporter.tick()
    expect(posted).toEqual([])
    reporter.watch()
    await reporter.tick()
    expect(posted).toHaveLength(1)
    expect(posted[0]?.report).toMatchObject({ keepAnnounced: true, lookupService: true, publishRelay: '', mapping: 'searching', via: 'none', fellBack: 'none', punchable: true, port: 51234, settled: false })
  })

  it('says it again only when something it says changed', async () => {
    const { state, posted, reporter } = rig()
    reporter.watch()
    await reporter.tick()
    await reporter.tick()
    expect(posted).toHaveLength(1)
    state.keepAnnounced = false
    await reporter.tick()
    state.mapping = { state: 'mapped', port: 51234 }
    state.via = 'port'
    await reporter.tick()
    expect(posted.map((entry) => [entry.report['keepAnnounced'], entry.report['mapping'], entry.report['mappedPort'], entry.report['via']])).toEqual([[true, 'searching', 0, 'none'], [false, 'searching', 0, 'none'], [false, 'mapped', 51234, 'port']])
  })

  it('sends a report the browser did not take again at the next look', async () => {
    const { state, posted, reporter } = rig()
    state.accepted = false
    reporter.watch()
    await reporter.tick()
    expect(posted).toEqual([])
    state.accepted = true
    await reporter.tick()
    expect(posted).toHaveLength(1)
  })

  it('starts the node listening on its port when the browser says punching cannot work, whatever else it was lent', async () => {
    const { failedWith, reporter } = rig(async () => ({ 'router-port': 'on', [PUNCH_FAILED_VALUE]: 'symmetric-nat' }))
    reporter.watch()
    await reporter.tick()
    expect(failedWith.length).toBeGreaterThan(0)
    expect(new Set(failedWith)).toEqual(new Set(['symmetric-nat']))
  })

  it('takes a cause it does not know, and values it cannot read, for nothing', async () => {
    const odd = rig(async () => ({ [PUNCH_FAILED_VALUE]: 'meteor' }))
    odd.reporter.watch()
    await odd.reporter.tick()
    expect(odd.failedWith).toEqual([])
    const unread = rig(async () => undefined)
    unread.reporter.watch()
    await unread.reporter.tick()
    expect(unread.failedWith).toEqual([])
    expect(unread.posted).toHaveLength(1)
  })

  it('looks again each time its timer fires, and stops when it is stopped', async () => {
    const { posted, state, timers, reporter } = rig()
    const stop = reporter.watch()
    await reporter.tick()
    state.keepAnnounced = false
    timers[0]?.()
    await reporter.tick()
    expect(posted).toHaveLength(2)
    stop()
    state.keepAnnounced = true
    await reporter.tick()
    expect(posted).toHaveLength(2)
  })
})
