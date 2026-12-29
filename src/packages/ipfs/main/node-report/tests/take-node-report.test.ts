import { describe, expect, it } from 'vitest'
import { createPublishSection } from '../publish-section.js'
import { createNodeSettings } from '../../node-settings/node-settings.js'
import { reachOfReport, reportOf, WITHDRAW_ROUTER_KEY } from '../../../node-report.js'
import type { PageReach } from '../../../node-report.js'
import { NODE_DEFAULTS } from '../../../node-values.js'
import { MAX_RELAY_ADDRESS } from '../../../node/relay.js'
import { MAX_REPORT_TEXT } from '../../../../../integrations/host-offer-wire.js'
import { installNodeReport } from '../take-node-report.js'

const REACH: PageReach = { mapping: { state: 'mapped', port: 51234 }, via: 'port', fellBack: 'none', punchable: true, port: 51234, settled: true }

function world () {
  const settings = createNodeSettings(undefined)
  const lines: string[] = []
  const section = createPublishSection()
  const taker = installNodeReport({ settings: () => settings, log: (line) => { lines.push(line) }, publishing: section })
  const wayOf = (): unknown => section.read()['way']
  return { settings, lines, taker, wayOf }
}

describe('what the node page says of the settings', () => {
  it('crosses the browser\'s door with the longest relay address a setting holds', () => {
    expect(MAX_REPORT_TEXT).toBeGreaterThanOrEqual(MAX_RELAY_ADDRESS)
  })

  it('reaches the settings core reads, so keep announced off and a relay hold', () => {
    const { settings, taker } = world()
    taker.take(reportOf({ ...NODE_DEFAULTS, keepAnnounced: false, publishRelay: '/dns4/relay.example.org/tcp/443/p2p/12D3KooWGzxzKZYveHXtpG6AsrUJBcWxHBFS2HsEoGTxrMLvKXtf' }, REACH))
    expect(settings.view().keepAnnounced).toBe(false)
    expect(settings.publishRelay()).toContain('relay.example.org')
  })

  it('changes nothing for what core already reads', () => {
    const { settings, taker } = world()
    taker.take(reportOf(NODE_DEFAULTS, REACH))
    expect(settings.view()).toEqual(NODE_DEFAULTS)
  })

  it('takes a value no setting takes for nothing and says so in fixed words', () => {
    const { settings, lines, taker } = world()
    taker.take({ ...reportOf(NODE_DEFAULTS, REACH), publishRelay: 'not a relay address' })
    expect(settings.publishRelay()).toBe('')
    expect(lines).toEqual(['[ipfs] a setting the node page reported is not one this browser takes'])
  })
})

describe('what the node page says of how it is reached', () => {
  it('reaches the package\'s section as the page said it', () => {
    const { taker, wayOf } = world()
    expect(wayOf()).toMatchObject({ mapping: 'off', via: 'none', fellBack: 'none' })
    taker.take(reportOf(NODE_DEFAULTS, REACH))
    expect(wayOf()).toMatchObject({ mapping: 'mapped', via: 'port', fellBack: 'none' })
    taker.take(reportOf(NODE_DEFAULTS, { mapping: { state: 'none' }, via: 'punch', fellBack: 'symmetric-nat', punchable: true, port: undefined, settled: false }))
    expect(wayOf()).toMatchObject({ mapping: 'none', via: 'punch', fellBack: 'symmetric-nat' })
  })

  it('leaves a report whose words are not the page\'s unread, and keeps the last reading', () => {
    const { lines, taker, wayOf } = world()
    taker.take(reportOf(NODE_DEFAULTS, REACH))
    taker.take({ ...reportOf(NODE_DEFAULTS, REACH), via: 'teleport' })
    expect(wayOf()).toMatchObject({ mapping: 'mapped', via: 'port' })
    expect(lines).toEqual(['[ipfs] the node page\'s report was not one this browser reads'])
    expect(reachOfReport({ ...reportOf(NODE_DEFAULTS, REACH), mapping: 'mapped', mappedPort: 0 })).toBeUndefined()
    expect(reachOfReport({ ...reportOf(NODE_DEFAULTS, REACH), fellBack: 'a cause nobody knows' })).toBeUndefined()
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
