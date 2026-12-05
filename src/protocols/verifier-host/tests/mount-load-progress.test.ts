// The mount the shell asks for when a tab opens a page records its steps and tells no one; the page's own document request, which can reach the
// host after it and joins that mount, claims them. A mount nobody claims posts nothing, and a document served from a kept mount lists its page only.

import { afterEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { FromHost, HostConfig } from '../protocol.js'
import { startHostOverIpfs } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ETH_PATHS } from '../../tests/name-router.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (): HostConfig {
  return { port: 0, namePaths: ETH_PATHS, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, fixtures: { 'tab.eth': `ipfs://${dag.root.toString()}` } }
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

const TAB = 'https://tab.eth'
const DOCUMENT = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }

/** The stages of the steps the host last posted for the load of `host` in `partition` (over the direct route), and how many messages it posted for it. */
function told (posted: FromHost[], host: string, partition: string): { stages: string[], messages: number } {
  const messages = posted.flatMap((message) => message.type === 'load-progress' && message.host === host && message.partition === partition && message.route === 'direct' ? [message] : [])
  return { stages: (messages.at(-1)?.steps.steps ?? []).map((step) => step.stage), messages: messages.length }
}

/** The tab's own document request: it answers once the page is sent. */
async function documentOf (running: RunningHost, host: string): Promise<number> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: running.port, path: '/', method: 'GET', servername: host, rejectUnauthorized: false, headers: { host, ...DOCUMENT } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end()
  })
}

/** Resolves once the host has posted the end of the load of `host`, which it does just after the answer. */
async function endedFor (posted: FromHost[], host: string, partition: string): Promise<void> {
  const until = Date.now() + 5_000
  while (!posted.some((message) => message.type === 'load-progress' && message.host === host && message.partition === partition && message.steps.ended !== undefined)) {
    if (Date.now() > until) throw new Error('the load never ended')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('the steps a mount asked for by the shell records', () => {
  it('posts nothing for a mount nobody claims, whichever partition it is in', async () => {
    const posted: FromHost[] = []
    const host = await startHostOverIpfs(config(), deps(posted))
    running.push(host)
    expect(await host.answer({ kind: 'mount', host: 'tab.eth', partition: TAB })).toMatchObject({ host: 'tab.eth' })
    expect(await host.answer({ kind: 'mount', host: 'tab.eth', partition: 'https://caller.example' })).toMatchObject({ host: 'tab.eth' })
    expect(posted.filter((message) => message.type === 'load-progress')).toEqual([])
  })

  it('posts nothing for a host that is no served name, such as the address the shell first loads', async () => {
    const posted: FromHost[] = []
    const host = await startHostOverIpfs(config(), deps(posted))
    running.push(host)
    await expect(host.answer({ kind: 'mount', host: 'ipfs.orivon', partition: 'https://ipfs.orivon' })).rejects.toThrow()
    expect(posted.filter((message) => message.type === 'load-progress')).toEqual([])
  })

  it('lists the name, the content and then the page, when the tab\'s document joins the mount the shell asked for', async () => {
    const posted: FromHost[] = []
    const host = await startHostOverIpfs(config(), deps(posted))
    running.push(host)
    const asked = host.answer({ kind: 'mount', host: 'tab.eth', partition: TAB })
    expect(await documentOf(host, 'tab.eth')).toBe(200)
    await asked
    await endedFor(posted, 'tab.eth', TAB)
    expect(told(posted, 'tab.eth', TAB).stages).toEqual(['name', 'content', 'page'])
  })

  it('lists the page only when the tab\'s document is served from a mount that was kept', async () => {
    const posted: FromHost[] = []
    const host = await startHostOverIpfs(config(), deps(posted))
    running.push(host)
    expect(await documentOf(host, 'tab.eth')).toBe(200)
    await endedFor(posted, 'tab.eth', TAB)
    const before = posted.length
    expect(await documentOf(host, 'tab.eth')).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 50))
    const again = told(posted.slice(before), 'tab.eth', TAB)
    expect(again.messages).toBeGreaterThan(0)
    expect(again.stages).toEqual(['page'])
  })
})
