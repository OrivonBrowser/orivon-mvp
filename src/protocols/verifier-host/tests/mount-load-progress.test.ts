// The mount the shell asks for when a tab opens a page lists its steps for the loading screen, because the page's own document request can
// reach the host after it and joins that mount. No other mount does: not another caller's, and not a host that is no served name.

import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { FromHost, HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (): HostConfig {
  return { port: 0, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, fixtures: { 'tab.eth': `ipfs://${dag.root.toString()}` } }
}

function deps (posted: FromHost[]): HostDeps {
  const gw = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  return {
    fetch: async (url, init) => await serve(url, init),
    routedFetch: () => async (url, init) => await serve(url, init),
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message: FromHost) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
}

/** The loads the host listed, each once: it posts again at every change of a load. */
const progressOf = (posted: FromHost[]): string[] => [...new Set(posted.flatMap((message) => message.type === 'load-progress' ? [`${message.host} ${message.partition}`] : []))]

describe('the steps a mount asked for by the shell lists', () => {
  it('lists the steps of the mount a tab asks for in the page\'s own partition', async () => {
    const posted: FromHost[] = []
    const host = await startHost(config(), deps(posted))
    running.push(host)
    expect(await host.answer({ kind: 'mount', host: 'tab.eth', partition: 'https://tab.eth' })).toMatchObject({ host: 'tab.eth' })
    expect(progressOf(posted)).toEqual(['tab.eth https://tab.eth'])
  })

  it('lists nothing for a caller that mounts the name in a partition of its own', async () => {
    const posted: FromHost[] = []
    const host = await startHost(config(), deps(posted))
    running.push(host)
    expect(await host.answer({ kind: 'mount', host: 'tab.eth', partition: 'https://caller.example' })).toMatchObject({ host: 'tab.eth' })
    expect(progressOf(posted)).toEqual([])
  })

  it('lists nothing for a host that is no served name, such as the address the shell first loads', async () => {
    const posted: FromHost[] = []
    const host = await startHost(config(), deps(posted))
    running.push(host)
    await expect(host.answer({ kind: 'mount', host: 'ipfs.orivon', partition: 'https://ipfs.orivon' })).rejects.toThrow()
    expect(progressOf(posted)).toEqual([])
  })
})
