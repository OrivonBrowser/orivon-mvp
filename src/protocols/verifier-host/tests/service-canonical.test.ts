// The spelling an integration gives an address, asked of the running host by the shell (`canonical`): answered by the scheme's row through the same answerer a load of the address asks, so the row on,
// the shape of the name, a claim held for one site and the tunnel's rules all hold, and every failure is a reply, never a thrown error.

import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER } from '../../resolution/load-order.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import type { FromHost, HostConfig } from '../protocol.js'
import { MAX_CANONICAL_PARTITION } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ETH_PATHS, ETH_ROWS } from '../../tests/name-router.test-helpers.js'

const CLAIM: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const SCOPED: SchemeClaim = { scheme: 'scopedproto', followsNames: false, onlyFrom: 'site.example', by: { row: 'p0123456789ac', name: 'Scoped Protocol', site: 'site.example' } }
const PAGE = 'https://asking.example'
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

type Call = Extract<FromHost, { type: 'protocol-call' }>

/** A host whose row answers `canonical` with `answer(name)`: the spelling in lower case by default, or the row's own words when it refuses. */
async function started (over: Partial<HostConfig> = {}, answer: (name: string) => unknown = (name) => ({ name: name.toLowerCase(), refusal: null })): Promise<{ host: RunningHost, calls: Call[] }> {
  const calls: Call[] = []
  let host: RunningHost | undefined
  const deps: HostDeps = {
    fetch: async () => { throw new Error('no direct fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message) => {
      if (message.type !== 'protocol-call') return
      calls.push(message)
      queueMicrotask(() => { host?.protocolReply({ type: 'protocol-reply', id: message.id, ok: true, value: message.call.fn === 'canonical' ? answer(message.call.name) : null }) })
    },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
  const config: HostConfig = {
    port: 0, namePaths: ETH_PATHS, nameResolvers: ETH_ROWS, gateways: ['https://gateway.test'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {},
    fixtures: {}, loadOrder: DEFAULT_LOAD_ORDER, protocolSchemes: [CLAIM, SCOPED], protocolPartitionSalt: '00112233',
    ...over
  }
  host = await startHost(config, deps)
  running.push(host)
  return { host, calls }
}

describe('a request for the spelling of an address', () => {
  it('is the spelling the row gives, asked of the row once, in the space of the page that asked and under no site of its own', async () => {
    const { host, calls } = await started()
    expect(await host.answer({ kind: 'canonical', scheme: 'fixproto', name: 'Hello', partition: PAGE })).toEqual({ ok: true, name: 'hello' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ scheme: 'fixproto', call: { fn: 'canonical', name: 'Hello' } })
    expect(calls[0]).not.toHaveProperty('route')
    expect(calls[0]).not.toHaveProperty('origin')
    // The row is told a key of the page's space, never the page.
    expect(JSON.stringify(calls[0])).not.toContain('asking.example')
  })

  it('is the row\'s own words when it refuses, and the reason in the browser\'s when it says none', async () => {
    const refusing = await started({}, () => ({ name: null, refusal: 'that is not a name this integration takes' }))
    expect(await refusing.host.answer({ kind: 'canonical', scheme: 'fixproto', name: 'x', partition: PAGE })).toMatchObject({ ok: false, refusal: 'that is not a name this integration takes', reason: expect.stringContaining('refused') })
  })

  it('is a refusal, in the integration\'s name, for a spelling that is no name main takes: an upper-case answer, a character no name has, never an answer main would drop as a host\'s fault', async () => {
    for (const spelling of ['Hello', 'a_b', 'a b']) {
      const { host, calls } = await started({}, () => ({ name: spelling, refusal: null }))
      const answer = await host.answer({ kind: 'canonical', scheme: 'fixproto', name: 'x', partition: PAGE })
      expect(answer, spelling).toEqual({ ok: false, reason: 'Fixture Protocol gave a spelling that is no address' })
      expect(calls, spelling).toHaveLength(1)
    }
  })

  it('is a refusal for a scheme no integration serves and for a claim held for one site, which the row is not asked about', async () => {
    const { host, calls } = await started()
    expect(await host.answer({ kind: 'canonical', scheme: 'nothing', name: 'x', partition: PAGE })).toMatchObject({ ok: false, reason: expect.stringContaining('no integration') })
    expect(await host.answer({ kind: 'canonical', scheme: 'scopedproto', name: 'x', partition: PAGE })).toMatchObject({ ok: false, reason: expect.stringContaining('site.example') })
    expect(calls).toEqual([])
  })

  it('is a refusal for a name that is not in the shape a row is asked about, which the row is not asked about', async () => {
    const { host, calls } = await started()
    for (const name of ['', 'a b', 'a/b', 'x'.repeat(254)]) expect(await host.answer({ kind: 'canonical', scheme: 'fixproto', name, partition: PAGE }), name).toMatchObject({ ok: false })
    expect(calls).toEqual([])
  })

  it('is asked on the tunnel of the page\'s profile, and only where the person let integrations serve it', async () => {
    const served = await started({ tunnelSitesReadIntegrations: { nym: true } })
    expect(await served.host.answer({ kind: 'canonical', scheme: 'fixproto', name: 'Hello', partition: PAGE, route: 'nym' })).toEqual({ ok: true, name: 'hello' })
    expect(served.calls[0]).toMatchObject({ route: 'nym' })
    const refused = await started({ tunnelSitesReadIntegrations: { socks5: true } })
    expect(await refused.host.answer({ kind: 'canonical', scheme: 'fixproto', name: 'Hello', partition: PAGE, route: 'nym' })).toMatchObject({ ok: false, reason: expect.stringContaining('tunnel') })
    expect(refused.calls).toEqual([])
  })

  it('is not an answer for a request that is not one: a host that was sent no scheme, name or page rejects', async () => {
    const { host } = await started()
    for (const request of [{ kind: 'canonical', scheme: 'fixproto', name: 'x' }, { kind: 'canonical', scheme: 'fixproto', name: 'x', partition: '' }, { kind: 'canonical', scheme: 'fixproto', name: 7, partition: PAGE }, { kind: 'canonical', scheme: 7, name: 'x', partition: PAGE }, { kind: 'canonical', scheme: 'fixproto', name: 'x', partition: 'p'.repeat(MAX_CANONICAL_PARTITION + 1) }]) {
      await expect(host.answer(request as never), JSON.stringify(request)).rejects.toThrow('not an address to spell')
    }
  })
})
