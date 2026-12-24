// test:changed reads scripts/ci/eth-canary-ranges.json
import { isIPv4 } from 'node:net'
import { describe, expect, it } from 'vitest'
import { capNotApplied, capRules, capSets, frozenEntries, frozenSaid, rangesOf } from '../eth-canary-cap.mjs'
import { ROWS, notApplied, ruleset } from '../eth-canary-network.mjs'

const row = (id: string): (typeof ROWS)[number] | undefined => ROWS.find((each) => each.id === id)

describe('the rows of a network that freezes long answers', () => {
  it('cap Cloudflare, every hosting network, or every connection, and the strict rows block the rest too', () => {
    expect(row('cap-16k-cloudflare')?.cap).toEqual(['cloudflare'])
    expect(row('cap-16k-hosting')?.cap).toEqual(['cloudflare', 'hetzner', 'ovh', 'digitalocean'])
    expect(row('cap-16k-all')?.cap).toBe('all')
    expect(row('strict-dns-first')?.cap).toBeUndefined()
    expect(row('strict-dns-first')?.block?.drop).toContain('dns.quad9.net')
    expect(row('strict-dns-first')?.block?.reject).toEqual(['ethereum-beacon-api.publicnode.com', 'delegated-ipfs.dev'])
    expect({ ...row('strict-all'), id: '', cap: undefined, known: undefined }).toEqual({ ...row('strict-dns-first'), id: '', cap: undefined, known: undefined })
    expect(row('strict-all')?.cap).toEqual(row('cap-16k-hosting')?.cap)
  })

  it('hold ranges that are IPv4 networks, each once', () => {
    const ranges = rangesOf(['cloudflare', 'hetzner', 'ovh', 'digitalocean'])
    expect(ranges.length).toBeGreaterThan(500)
    expect(new Set(ranges).size).toBe(ranges.length)
    expect(ranges.filter((range: string) => !isIPv4(range.split('/')[0] ?? '') || !(Number(range.split('/')[1]) >= 8))).toEqual([])
  })

  it('freeze what comes in, over TCP and UDP, and leave the resolver\'s answers alone where all is capped', () => {
    const some = ruleset({ resolver: '192.0.2.53', cap: ['cloudflare'] })
    expect(some).toContain('oifname "veth-eth" ip saddr @capped meta l4proto { tcp, udp } ct reply bytes > 16384')
    expect(some).toContain('104.16.0.0/13')
    const all = ruleset({ resolver: '192.0.2.53', cap: 'all' })
    expect(all).not.toContain('@capped')
    expect(all.indexOf('192.0.2.53 meta l4proto { tcp, udp } th sport 53 accept')).toBeLessThan(all.indexOf('ct reply bytes'))
    expect(capSets('all')).not.toContain('set capped')
    expect(capRules('x', ['ovh'], '192.0.2.53')).toHaveLength(1)
    expect(ruleset({ resolver: '192.0.2.53' })).not.toContain('frozen')
  })

  it('say a cap that did not take, never a pass', () => {
    const froze = { host: 'a.example', got: 'froze', arrived: 11_000 }
    expect(capNotApplied([froze, { host: 'b.example', got: 'ECONNREFUSED', arrived: 0 }])).toBeUndefined()
    expect(capNotApplied([froze, { host: 'b.example', got: 'went on', arrived: 70_000 }])).toContain('b.example sent 70000 bytes')
    expect(capNotApplied([{ host: 'b.example', got: 'ENOTFOUND', arrived: 0 }])).toContain('no long answer could be tried')
    expect(capNotApplied(undefined)).toContain('no long answer')
    expect(notApplied({ id: 'x', cap: 'all' }, { control: 'connected', capped: [] })).toContain('no long answer')
  })

  it('count the frozen connections by server', () => {
    const json = JSON.stringify({ nftables: [{ metainfo: {} }, { set: { elem: [{ concat: ['192.0.2.1', 6, 443, 5000] }, { elem: { val: { concat: ['192.0.2.1', 'tcp', 443, 5001] } } }, { concat: ['192.0.2.9', 17, 4001, 4001] }] } }] })
    expect(frozenEntries(json)).toEqual(['192.0.2.1', '192.0.2.1', '192.0.2.9'])
    expect(frozenSaid(frozenEntries(json), new Map([['192.0.2.1', ['a.example', 'b.example']]]))).toBe('froze 3 connections: a.example or b.example x2, others x1')
    expect(frozenSaid([], new Map())).toBe('no connection reached the cap')
  })
})
