import { describe, expect, it } from 'vitest'
import { NAT64_PREFIX, deadDials, hostsIn, mapRules, unboundConf } from '../eth-canary-ipv6.mjs'
import { notApplied, table } from '../eth-canary-network.mjs'
import { cgroupWrites, labelOf, usageNote, wrapperScript } from '../eth-canary-weak.mjs'

describe('the eth canary\'s weak computer', () => {
  it('writes a half core, a memory bound and a disk bound as the cgroup takes them', () => {
    expect(cgroupWrites({ cpu: 0.5, memoryMb: 3072, swapMb: 1024 })).toEqual({ 'cpu.max': '50000 100000', 'memory.max': '3221225472', 'memory.swap.max': '1073741824' })
    expect(cgroupWrites({ diskMBs: 30 }, '8:0')).toEqual({ 'io.max': '8:0 rbps=31457280 wbps=31457280 riops=120 wiops=120' })
    expect(cgroupWrites({})).toEqual({})
  })

  it('puts Orivon, and only it, into the cgroup, and traces it only when asked', () => {
    const limited = wrapperScript({ binary: '/e', cgroup: '/c', trace: undefined })
    expect(limited).toContain('tee /c/cgroup.procs')
    expect(limited).toContain('exec \'/e\' "$@"')
    expect(wrapperScript({ binary: '/e', cgroup: undefined, trace: '/t' })).toBe('#!/bin/sh\nexec strace -f --seccomp-bpf -qq -tt -yy -e trace=connect -o \'/t\' \'/e\' "$@"\n')
  })

  it('names a process by what it is', () => {
    expect(labelOf(['/x/electron', '--no-sandbox', '.'])).toBe('main')
    expect(labelOf(['/x/electron --type=renderer --lang=en'])).toBe('renderer')
    expect(labelOf(['/x/electron', '--type=utility', '--utility-sub-type=network.mojom.NetworkService'])).toBe('utility NetworkService')
    expect(labelOf(['/r/ipfs-node/orivon-ipfs-node', 'serve'])).toBe('orivon-ipfs-node')
  })

  it('says what used the processor, and what was killed', () => {
    const usage = { processor: 'x', cpuSeconds: 30, throttledSeconds: 12, peakBytes: 1.5 * 1024 ** 3, oomKills: 1, processes: [{ pid: 1, label: 'main', seconds: 10 }, { pid: 2, label: 'renderer', seconds: 4 }, { pid: 3, label: 'renderer', seconds: 8 }] }
    expect(usageNote(usage)).toBe('cpu 30 s (renderer 12.0, main 10.0), held back 12 s, peak 1.50 GiB, 1 killed for memory')
    expect(table([{ id: 'cpu-half', outcome: { attempt: { ok: true, ms: 1000, title: 't', words: '', steps: { syncedMs: 500 } }, usage } }])).toContain('synced 0.5 s; cpu 30 s')
  })
})

describe('the eth canary\'s network with only IPv6', () => {
  it('answers every name with a translated address', () => {
    expect(unboundConf('192.0.2.53')).toContain('dns64-ignore-aaaa: "."')
    expect(unboundConf('192.0.2.53')).toContain('forward-addr: 192.0.2.53')
  })

  it('carries a known server\'s own IPv6 address to the translator', () => {
    expect(hostsIn(['const a = ["https://A.example/x", "https://b.example"]', 'https://a.example'])).toEqual(['a.example', 'b.example'])
    expect(mapRules([['2001:db8::1', '192.0.2.7']], 'veth-eth')).toContain('iifname "veth-eth" ip6 daddr 2001:db8::1 dnat to 64:ff9b::192.0.2.7')
  })

  it('lists what was dialled and could not be reached', () => {
    const trace = [
      '7 10:00:00.1 connect(3<TCP:[1]>, {sa_family=AF_INET, sin_port=htons(443), sin_addr=inet_addr("1.1.1.1")}, 16) = -1 ENETUNREACH (Network is unreachable)',
      '7 10:00:00.2 connect(3<TCP:[1]>, {sa_family=AF_INET, sin_port=htons(443), sin_addr=inet_addr("1.1.1.1")}, 16 <unfinished ...>',
      '7 10:00:00.3 connect(4<TCP:[2]>, {sa_family=AF_INET, sin_port=htons(5001), sin_addr=inet_addr("127.0.0.1")}, 16) = 0',
      '7 10:00:00.4 connect(5<TCPv6:[3]>, {sa_family=AF_INET6, sin6_port=htons(853), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "2620:fe::fe", &sin6_addr), sin6_scope_id=0}, 28) = -1 ENETUNREACH (Network is unreachable)',
      '7 10:00:00.5 connect(6<TCPv6:[4]>, {sa_family=AF_INET6, sin6_port=htons(443), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "64:ff9b::101:101", &sin6_addr), sin6_scope_id=0}, 28) = -1 EINPROGRESS (Operation now in progress)'
      , '7 10:00:00.6 connect(7<UDP:[5]>, {sa_family=AF_INET, sin_port=htons(80), sin_addr=inet_addr("9.9.9.9")}, 16) = -1 ENETUNREACH (Network is unreachable)'
    ].join('\n')
    expect(deadDials(trace)).toEqual([['1.1.1.1:443', 2], ['[2620:fe::fe]:853', 1]])
  })

  it('is not applied while IPv4 can still be dialled or a name is not translated', () => {
    const reached = { control: 'connected', controlMs: 5, blocked: [], v4Literal: 'ENETUNREACH', synthesized: `${NAT64_PREFIX}c000:aa` }
    expect(notApplied({ id: 'x', ipv6: true }, reached)).toBeUndefined()
    expect(notApplied({ id: 'x', ipv6: true }, { ...reached, v4Literal: 'connected' })).toContain('not IPv6 only')
    expect(notApplied({ id: 'x', ipv6: true }, { ...reached, synthesized: 'ENOTFOUND' })).toContain('not IPv6 only')
  })
})
