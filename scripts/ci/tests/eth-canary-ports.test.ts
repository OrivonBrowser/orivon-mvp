import { describe, expect, it } from 'vitest'
import { ROWS, notApplied, ruleset } from '../eth-canary-network.mjs'
import { WEB_PORTS_ROWS, portsNotApplied } from '../eth-canary-ports.mjs'

describe('the network that lets out only DNS and the web\'s two ports', () => {
  it('is among the nightly rows', () => {
    expect(ROWS.filter((row) => row.block?.webPortsOnly !== undefined)).toEqual(WEB_PORTS_ROWS)
  })

  it('accepts DNS and TCP 80 and 443, then drops the rest, UDP to 443 with it', () => {
    const rules = ruleset({ resolver: '192.0.2.53', webPortsOnly: 'drop' }).split('\n').map((line) => line.trim()).filter((line) => line.startsWith('iifname'))
    expect(rules).toEqual(['iifname "veth-eth" udp dport 53 accept', 'iifname "veth-eth" tcp dport { 53, 80, 443 } accept', 'iifname "veth-eth" counter drop'])
  })

  it('answers TCP with a reset where the firewall refuses', () => {
    expect(ruleset({ resolver: '192.0.2.53', webPortsOnly: 'reject' })).toMatch(/tcp counter reject with tcp reset\n.*counter drop/)
  })

  it('says a port that was not closed, never a pass', () => {
    const reached = { control: 'connected', controlMs: 20, blocked: [], closedPort: 'connected' }
    expect(notApplied({ id: 'x', block: { webPortsOnly: 'drop' } }, reached)).toContain('port 22')
    expect(portsNotApplied('drop', 'timed out')).toBeUndefined()
    expect(portsNotApplied('reject', 'ECONNREFUSED')).toBeUndefined()
    expect(portsNotApplied('reject', 'timed out')).toContain('ECONNREFUSED')
  })
})
