import { afterEach, describe, expect, it } from 'vitest'
import { buildQuery, parseAnswer } from '../../dns/message.js'
import { startDnsServer } from '../../dns/tests/dns-server.test-helpers.js'
import type { DnsFixture, Zone } from '../../dns/tests/dns-server.test-helpers.js'
import { askServers, parseServer } from '../dns-classic.js'

const QUESTION = { id: 7, name: 'mail.example.net', type: 16 }
const fixtures: DnsFixture[] = []
const serve = async (zone: Zone): Promise<DnsFixture> => { const fixture = await startDnsServer(zone); fixtures.push(fixture); return fixture }
const ask = async (servers: string[], timeoutMs = 2_000, signal = new AbortController().signal): Promise<Uint8Array> => await askServers(servers, buildQuery(QUESTION), signal, timeoutMs)
const TXT: Zone = () => ({ records: [{ type: 16, data: [1, 0x61] }] })

afterEach(async () => { await Promise.all(fixtures.splice(0).map(async (fixture) => { await fixture.close() })) })

describe('parseServer', () => {
  it('reads the forms dns.getServers() writes', () => {
    expect(['1.2.3.4', '1.2.3.4:5353', '::1', '[::1]:5353', 'fe80::1%eth0'].map(parseServer)).toEqual([
      { host: '1.2.3.4', port: 53 }, { host: '1.2.3.4', port: 5353 }, { host: '::1', port: 53 }, { host: '::1', port: 5353 }, { host: 'fe80::1%eth0', port: 53 }
    ])
    expect(parseServer('dns.example.net')).toBeUndefined()
  })
})

describe('askServers', () => {
  it('asks over UDP', async () => {
    const fixture = await serve(TXT)
    expect(parseAnswer(await ask([fixture.server]), QUESTION).records).toHaveLength(1)
    expect(fixture.asked).toEqual(['udp 16 mail.example.net'])
  })

  it('asks again over TCP when the answer is cut short', async () => {
    const fixture = await serve(() => ({ truncatedOverUdp: true, records: [{ type: 16, data: [1, 0x62] }] }))
    expect(parseAnswer(await ask([fixture.server]), QUESTION).records).toHaveLength(1)
    expect(fixture.asked).toEqual(['udp 16 mail.example.net', 'tcp 16 mail.example.net'])
  })

  it('tries twice in all, and then says it timed out', async () => {
    const silent = await serve(() => ({ silent: true }))
    await expect(ask([silent.server], 200)).rejects.toMatchObject({ code: 'ETIMEOUT' })
    expect(silent.asked).toHaveLength(2)
  })

  it('moves to the next server after a silent or a failing one', async () => {
    const silent = await serve(() => ({ silent: true }))
    const failing = await serve(() => ({ rcode: 2 }))
    const good = await serve(TXT)
    expect((await ask([silent.server, good.server], 200))[3]).toBe(0x80)
    expect((await ask([failing.server, good.server]))[3]).toBe(0x80)
  })

  it('keeps a failing answer when no server does better', async () => {
    const failing = await serve(() => ({ rcode: 5 }))
    expect((await ask([failing.server]))[3]).toBe(0x85)
    expect(failing.asked).toHaveLength(2)
  })

  it('stops at once when the question is abandoned', async () => {
    const silent = await serve(() => ({ silent: true }))
    const stop = new AbortController()
    const asked = ask([silent.server], 60_000, stop.signal)
    stop.abort()
    await expect(asked).rejects.toMatchObject({ code: 'ECANCELLED' })
    expect(silent.asked.length).toBeLessThanOrEqual(1)
  })

  it('moves past a server the socket cannot be connected to, as every one is with no network', async () => {
    const good = await serve(TXT)
    // The system refuses the broadcast address to a socket that did not ask for it: the same failure, on any network.
    expect((await ask(['255.255.255.255', good.server]))[3]).toBe(0x80)
    await expect(ask(['255.255.255.255'])).rejects.toMatchObject({ code: 'ECONNREFUSED' })
  })

  it('says so when there is no server to ask', async () => {
    await expect(ask([])).rejects.toMatchObject({ code: 'ECONNREFUSED' })
  })
})
