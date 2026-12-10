import { describe, expect, it } from 'vitest'
import { PUBLISH_HELD, PUBLISH_HELD_VALUE, PUBLISH_YES_VALUE, PUNCH_FAILED_VALUE } from '../../node-report.js'
import { NODE_DEFAULTS } from '../../node-values.js'
import { createReporter } from '../report.js'
import type { ReporterDeps } from '../report.js'
import { createToldOfPublishing } from '../told.js'

type Mapping = ReturnType<ReporterDeps['publishing']['mapping']>

function rig (values: () => Promise<Record<string, string> | undefined> = async () => ({}), yes?: () => Promise<void>, notes?: ReporterDeps['notes']) {
  const state = { keepAnnounced: true, mapping: { state: 'searching' } as Mapping, via: 'none' as 'none' | 'port' | 'punch', fellBack: 'none' as 'none' | 'symmetric-nat', accepted: true }
  const posted: Array<{ report: Record<string, unknown> }> = []
  const failedWith: string[] = []
  const publishing = { yeses: 0, changes: 0 }
  const choice = { owed: false, delivered: 0 }
  const timers: Array<() => void> = []
  const reporter = createReporter({
    ...(notes !== undefined && { notes }),
    settings: { view: () => ({ ...NODE_DEFAULTS, keepAnnounced: state.keepAnnounced }) },
    publishing: {
      mapping: () => state.mapping,
      via: () => state.via,
      fellBack: () => state.fellBack,
      punchable: () => true,
      port: () => 51234,
      settled: () => false,
      punchFailed: (cause) => { failedWith.push(cause); return true },
      yes: yes ?? (async () => { publishing.yeses += 1 }),
      changed: () => { publishing.changes += 1 }
    },
    told: createToldOfPublishing(),
    portChoice: { pending: () => choice.owed, delivered: () => { choice.owed = false; choice.delivered += 1 } },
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
  return { state, posted, failedWith, publishing, choice, timers, reporter }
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

describe('the node page hearing what the browser says of publishing', () => {
  const HELD = { [PUBLISH_HELD_VALUE]: PUBLISH_HELD }

  it('tells the publish port when the node starts to hold something and when it stops, and not while nothing changes', async () => {
    let lent: Record<string, string> = {}
    const { publishing, reporter } = rig(async () => lent)
    reporter.watch()
    await reporter.tick()
    await reporter.tick()
    expect(publishing.changes).toBe(0)
    lent = HELD
    await reporter.tick()
    await reporter.tick()
    expect(publishing.changes).toBe(1)
    lent = {}
    await reporter.tick()
    expect(publishing.changes).toBe(2)
  })

  it('tells the publish port of a yes that came after its first look, once each, and of none that came before', async () => {
    let lent: Record<string, string> = { [PUBLISH_YES_VALUE]: '2' }
    const { publishing, reporter } = rig(async () => lent)
    reporter.watch()
    await reporter.tick()
    expect(publishing.yeses).toBe(0)
    lent = { [PUBLISH_YES_VALUE]: '3' }
    await reporter.tick()
    await reporter.tick()
    expect(publishing.yeses).toBe(1)
    lent = { [PUBLISH_YES_VALUE]: '4', ...HELD }
    await reporter.tick()
    expect(publishing.yeses).toBe(2)
    expect(publishing.changes).toBe(1)
  })

  it('does not wait for the port to be asked for before it says the rest', async () => {
    const lent: Record<string, string> = { [PUBLISH_YES_VALUE]: '1' }
    const { state, posted, reporter } = rig(async () => lent, async () => await new Promise<void>(() => {}))
    reporter.watch()
    await reporter.tick()
    lent[PUBLISH_YES_VALUE] = '2'
    state.keepAnnounced = false
    await reporter.tick()
    expect(posted.map((entry) => entry.report['keepAnnounced'])).toEqual([true, false])
  })

  it('takes in whether the node holds something before anything else, without the yes or a report', async () => {
    const lent: Record<string, string> = { ...HELD, [PUBLISH_YES_VALUE]: '1' }
    const { posted, publishing, reporter } = rig(async () => lent)
    await reporter.hear()
    expect(publishing.changes).toBe(1)
    expect(publishing.yeses).toBe(0)
    expect(posted).toEqual([])
    await reporter.hear()
    expect(publishing.changes).toBe(1)
    reporter.watch()
    await reporter.tick()
    expect(publishing.yeses).toBe(0)
    lent[PUBLISH_YES_VALUE] = '2'
    await reporter.tick()
    expect(publishing.yeses).toBe(1)
  })

  it('hears nothing of publishing from values it cannot read', async () => {
    const { publishing, reporter } = rig(async () => undefined)
    await reporter.hear()
    reporter.watch()
    await reporter.tick()
    expect(publishing.changes).toBe(0)
    expect(publishing.yeses).toBe(0)
  })
})

describe('the node page asking the browser to carry an earlier choice not to open a port', () => {
  it('says so in each report while the choice is owed, and once the browser took it says it no more', async () => {
    const { choice, posted, reporter } = rig()
    choice.owed = true
    reporter.watch()
    await reporter.tick()
    expect(posted[0]?.report['withdrawRouter']).toBe(true)
    expect(choice.delivered).toBe(1)
    await reporter.tick()
    expect(posted).toHaveLength(2)
    expect(posted[1]?.report).not.toHaveProperty('withdrawRouter')
    expect(choice.delivered).toBe(1)
  })

  it('says it again at the next look when the browser did not take the report, and counts it delivered only when it did', async () => {
    const { choice, state, posted, reporter } = rig()
    choice.owed = true
    state.accepted = false
    reporter.watch()
    await reporter.tick()
    expect(choice.delivered).toBe(0)
    expect(choice.owed).toBe(true)
    state.accepted = true
    await reporter.tick()
    expect(posted[0]?.report['withdrawRouter']).toBe(true)
    expect(choice.delivered).toBe(1)
  })

  it('says nothing of it when the choice is not owed', async () => {
    const { posted, reporter } = rig()
    reporter.watch()
    await reporter.tick()
    expect(posted[0]?.report).not.toHaveProperty('withdrawRouter')
  })
})

describe('the node page telling what it counted', () => {
  it('says each group of counts and the state once, says again only the one that changed, and sends again what was not taken', async () => {
    let announces = 1
    const { state, posted, reporter } = rig(undefined, undefined, { reports: () => [{ 'pub.group': 'announces', 'pub.page': 9, 'pub.ok': announces }, { 'pub.state': 'now', 'pub.reach': 'direct', 'pub.reason': 'none', 'pub.kept': 0 }] })
    reporter.watch()
    state.accepted = false
    await reporter.tick()
    expect(posted).toEqual([])
    state.accepted = true
    await reporter.tick()
    expect(posted.map((each) => each.report['pub.group'] ?? each.report['pub.state'] ?? 'settings').sort()).toEqual(['announces', 'now', 'settings'])
    await reporter.tick()
    expect(posted).toHaveLength(3)
    announces = 2
    await reporter.tick()
    expect(posted).toHaveLength(4)
    expect(posted.at(-1)?.report).toMatchObject({ 'pub.group': 'announces', 'pub.ok': 2 })
  })
})
