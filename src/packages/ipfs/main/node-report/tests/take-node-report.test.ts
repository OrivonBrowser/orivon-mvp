import { afterEach, describe, expect, it } from 'vitest'
import { askNodeToListen, clearNodeReach, nodeReachReported, sayNodeHolds, sayPublishYes } from '../../../../../main/announce/node-reach-hook.js'
import { createNodeSettings } from '../../node-settings/node-settings.js'
import { PUBLISH_HELD, PUBLISH_HELD_VALUE, PUBLISH_YES_VALUE, PUNCH_FAILED_VALUE, reachOfReport, reportOf, WITHDRAW_ROUTER_KEY } from '../../../node-report.js'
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

describe('what the announcer says of publishing', () => {
  it('lends the page nothing before a yes while the node holds nothing', () => {
    const { taker } = world()
    expect(taker.values()).toEqual({})
  })

  it('lends the page the yeses and whether the node holds something as the announcer says them, beside the cause to listen for', () => {
    const { taker } = world()
    sayPublishYes()
    expect(taker.values()).toEqual({ [PUBLISH_YES_VALUE]: '1' })
    sayPublishYes()
    sayNodeHolds(true)
    expect(taker.values()).toEqual({ [PUBLISH_YES_VALUE]: '2', [PUBLISH_HELD_VALUE]: PUBLISH_HELD })
    taker.take(reportOf(NODE_DEFAULTS, { mapping: { state: 'none' }, via: 'punch', fellBack: 'none', punchable: true, port: 51234, settled: true }))
    expect(askNodeToListen('symmetric-nat')).toBe(true)
    expect(taker.values()).toEqual({ [PUNCH_FAILED_VALUE]: 'symmetric-nat', [PUBLISH_YES_VALUE]: '2', [PUBLISH_HELD_VALUE]: PUBLISH_HELD })
    sayNodeHolds(false)
    expect(taker.values()).toEqual({ [PUNCH_FAILED_VALUE]: 'symmetric-nat', [PUBLISH_YES_VALUE]: '2' })
  })
})

describe('the earlier choice not to open a port, carried as a withdrawal of the router grant', () => {
  const settled = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

  it('withdraws the grant each time the page says so, and says so in the log', async () => {
    const settings = createNodeSettings(undefined)
    const lines: string[] = []
    let withdrawn = 0
    const taker = installNodeReport({ settings: () => settings, log: (line) => { lines.push(line) }, withdrawRouter: async () => { withdrawn += 1 } })
    taker.take(reportOf(NODE_DEFAULTS, REACH, true))
    await settled()
    expect(withdrawn).toBe(1)
    expect(lines).toEqual(['[ipfs] the earlier choice not to open a port is carried: the node\'s router grant is withdrawn'])
    taker.take(reportOf(NODE_DEFAULTS, REACH))
    await settled()
    expect(withdrawn).toBe(1)
  })

  it('withdraws it even when the reach words of the report are not the page\'s, and says in words when it could not', async () => {
    const settings = createNodeSettings(undefined)
    const lines: string[] = []
    let withdrawn = 0
    const taker = installNodeReport({ settings: () => settings, log: (line) => { lines.push(line) }, withdrawRouter: async () => { withdrawn += 1; throw new Error('no broker') } })
    taker.take({ ...reportOf(NODE_DEFAULTS, REACH, true), via: 'teleport' })
    await settled()
    expect(withdrawn).toBe(1)
    expect(lines).toContain('[ipfs] the router grant was not withdrawn for the earlier choice not to open a port')
  })

  it('withdraws nothing for a word that is not true, or where there is nothing to withdraw with', async () => {
    const settings = createNodeSettings(undefined)
    let withdrawn = 0
    const withDoor = installNodeReport({ settings: () => settings, log: () => {}, withdrawRouter: async () => { withdrawn += 1 } })
    withDoor.take({ ...reportOf(NODE_DEFAULTS, REACH), [WITHDRAW_ROUTER_KEY]: 'yes' })
    const without = installNodeReport({ settings: () => settings, log: () => {} })
    without.take(reportOf(NODE_DEFAULTS, REACH, true))
    await settled()
    expect(withdrawn).toBe(0)
  })
})
