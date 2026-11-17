// The host lists the walk a front's question starts as a load it tells main of, before any mount of the name: the steps of the name step reach main as
// `load-progress` for the host, in the origin of its page, and the load the mount makes after it is told apart from it.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { FromHost, HostConfig, NameResolverEntry } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const dag = await buildDag({ 'index.html': '<h1>from a resolver</h1>' })
const CID = dag.root.toString()
const ENTRY: NameResolverEntry = { namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }
const SAID = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [], provenance: { by: 'Helios', proven: true } }
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

/** A host whose one name resolver says `answer` once `holdMs` has passed, and the `load-progress` messages it posts. */
async function hostThatPosts (holdMs = 0, answer: unknown = SAID): Promise<{ readonly host: RunningHost, readonly posted: Array<Extract<FromHost, { type: 'load-progress' }>> }> {
  const gateways = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gateways.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  const posted: Array<Extract<FromHost, { type: 'load-progress' }>> = []
  let started: RunningHost | undefined
  const deps: HostDeps = {
    fetch: serve,
    routedFetch: () => serve,
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message) => {
      if (message.type === 'load-progress') posted.push(message)
      if (message.type !== 'code-call' || !message.code.startsWith('NAMES_')) return
      setTimeout(() => { started?.codeReply({ type: 'code-reply', id: message.id, ok: true, value: answer }) }, holdMs)
    },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
  const config: HostConfig = { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, namePaths: { integration: ['fixturens'], engine: [], other: 'engine', found: [] }, nameResolvers: [ENTRY] }
  const host = await startHost(config, deps)
  started = host
  running.push(host)
  return { host, posted }
}

describe('the question "what becomes of this host"', () => {
  it('tells main of the walk as a load of the host in the origin of its page, with the name step running while the resolver is asked', async () => {
    const { host, posted } = await hostThatPosts(150)
    const outcome = host.answer({ kind: 'name-outcome', host: 'site.fixturens' })
    await vi.waitFor(() => { expect(posted).toHaveLength(1) })
    expect(posted[0]).toMatchObject({ type: 'load-progress', host: 'site.fixturens', partition: 'https://site.fixturens', route: 'direct', steps: { steps: [{ stage: 'name', by: 'Fixture names', label: 'Finding where site.fixturens points', state: 'running' }] } })
    expect(posted[0]?.steps.ended).toBeUndefined()
    expect(await outcome).toEqual({ kind: 'content' })
    // The change reaches main at the interval the loading screen is drawn at.
    await vi.waitFor(() => { expect(posted.at(-1)?.steps).toMatchObject({ steps: [{ stage: 'name', state: 'done' }] }) })
    expect(posted.at(-1)?.steps.ended).toBeUndefined()
  })

  it('tells nothing for a host the engine takes, which no walk is made for', async () => {
    const { host, posted } = await hostThatPosts()
    expect(await host.answer({ kind: 'name-outcome', host: 'localhost' })).toEqual({ kind: 'engine' })
    expect(posted).toEqual([])
  })

  it('ends the load failed when the resolver has nothing for the name', async () => {
    const { host, posted } = await hostThatPosts(0, { ownerDefault: null, records: [] })
    expect(await host.answer({ kind: 'name-outcome', host: 'site.fixturens' })).toEqual({ kind: 'stop', reason: 'not-found' })
    expect(posted.at(-1)?.steps).toMatchObject({ ended: 'failed', steps: [{ stage: 'name', state: 'failed' }] })
  })
})
