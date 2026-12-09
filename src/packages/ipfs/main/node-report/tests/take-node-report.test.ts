import { afterEach, describe, expect, it } from 'vitest'
import { askNodeToListen, clearNodeReach, nodeReachReported } from '../../../../../main/announce/node-reach-hook.js'
import { createNodeSettings } from '../../node-settings/node-settings.js'
import { PUNCH_FAILED_VALUE, reachOfReport, reportOf } from '../../../node-report.js'
import type { PageReach } from '../../../node-report.js'
import { NODE_DEFAULTS } from '../../../node-values.js'
import { installNodeReport } from '../take-node-report.js'

afterEach(() => { clearNodeReach() })

const REACH: PageReach = { mapping: { state: 'mapped', port: 51234 }, via: 'port', fellBack: 'none', punchable: true, port: 51234, settled: true }

function world () {
  const settings = createNodeSettings(undefined)
  const lines: string[] = []
  const taker = installNodeReport({ settings: () => settings, log: (line) => { lines.push(line) } })
  return { settings, lines, taker }
}

describe('what the node page says of the settings', () => {
  it('reaches the settings the announcer reads, so keep announced off and a relay hold', () => {
    const { settings, taker } = world()
    const changed: string[] = []
    settings.onChange((setting) => { changed.push(setting) })
    taker.take(reportOf({ ...NODE_DEFAULTS, keepAnnounced: false, publishRelay: '/dns4/relay.example.org/tcp/443/p2p/12D3KooWGzxzKZYveHXtpG6AsrUJBcWxHBFS2HsEoGTxrMLvKXtf' }, REACH))
    expect(settings.keepAnnounced()).toBe(false)
    expect(settings.publishRelay()).toContain('relay.example.org')
    expect(changed.sort()).toEqual(['announce', 'relay'])
  })

  it('changes nothing, and notifies nobody, for what the announcer already reads', () => {
    const { settings, taker } = world()
    const changed: string[] = []
    settings.onChange((setting) => { changed.push(setting) })
    taker.take(reportOf(NODE_DEFAULTS, REACH))
    expect(changed).toEqual([])
  })

  it('takes a value no setting takes for nothing and says so in fixed words', () => {
    const { settings, lines, taker } = world()
    taker.take({ ...reportOf(NODE_DEFAULTS, REACH), publishRelay: 'not a relay address' })
    expect(settings.publishRelay()).toBe('')
    expect(lines).toEqual(['[ipfs] a setting the node page reported is not one this browser takes'])
  })
})

describe('what the node page says of how it is reached', () => {
  it('reaches the announcer\'s reach source as the page said it', () => {
    const { taker } = world()
    expect(nodeReachReported()).toBeUndefined()
    taker.take(reportOf(NODE_DEFAULTS, REACH))
    expect(nodeReachReported()).toEqual(REACH)
    taker.take(reportOf(NODE_DEFAULTS, { mapping: { state: 'none' }, via: 'punch', fellBack: 'none', punchable: true, port: undefined, settled: false }))
    expect(nodeReachReported()).toEqual({ mapping: { state: 'none' }, via: 'punch', fellBack: 'none', punchable: true, port: undefined, settled: false })
  })

  it('leaves a report whose words are not the page\'s unread, and keeps the last reading', () => {
    const { lines, taker } = world()
    taker.take(reportOf(NODE_DEFAULTS, REACH))
    taker.take({ ...reportOf(NODE_DEFAULTS, REACH), via: 'teleport' })
    expect(nodeReachReported()).toEqual(REACH)
    expect(lines).toEqual(['[ipfs] the node page\'s report was not one this browser reads'])
    expect(reachOfReport({ ...reportOf(NODE_DEFAULTS, REACH), mapping: 'mapped', mappedPort: 0 })).toBeUndefined()
    expect(reachOfReport({ ...reportOf(NODE_DEFAULTS, REACH), fellBack: 'a cause nobody knows' })).toBeUndefined()
  })
})

describe('asking the node to listen on its port instead of punching', () => {
  const PUNCHING: PageReach = { mapping: { state: 'none' }, via: 'punch', fellBack: 'none', punchable: true, port: 51234, settled: true }

  it('is on its way for a node started to punch, and the page is lent the cause until it says it listens', () => {
    const { taker } = world()
    taker.take(reportOf(NODE_DEFAULTS, PUNCHING))
    expect(taker.values()).toEqual({})
    expect(askNodeToListen('symmetric-nat')).toBe(true)
    expect(taker.values()).toEqual({ [PUNCH_FAILED_VALUE]: 'symmetric-nat' })
    taker.take(reportOf(NODE_DEFAULTS, { ...PUNCHING, via: 'port', fellBack: 'symmetric-nat' }))
    expect(taker.values()).toEqual({})
  })

  it('is not on its way for a node that was not punching, or was sent back already, and lends nothing', () => {
    const { taker } = world()
    expect(askNodeToListen('no-public-relay')).toBe(false)
    taker.take(reportOf(NODE_DEFAULTS, REACH))
    expect(askNodeToListen('no-public-relay')).toBe(false)
    taker.take(reportOf(NODE_DEFAULTS, { ...PUNCHING, via: 'port', fellBack: 'no-public-relay' }))
    expect(askNodeToListen('no-public-relay')).toBe(false)
    expect(taker.values()).toEqual({})
  })
})
