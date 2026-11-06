import { describe, expect, it } from 'vitest'
import type { MountedSite } from '../../resolution/providers.js'
import type { NameRecord } from '../../resolution/records.js'
import { createSwarmGatherer } from '../gatherer.js'
import { referenceCid } from '../reference.js'
import { buildSite } from '../../../../test/apps/swarm-gateway/encode.mjs'
import type { FeedIndexStore } from '../feed.js'
import { A, fakeSwarm } from './swarm.test-helpers.js'

const SITE = { 'index.html': '<h1>home</h1>', 'style.css': 'body{}', 'app.js': 'run()' }
const noFeeds: FeedIndexStore = { highest: () => undefined, record: () => {} }

const recordFor = (reference: string): NameRecord => ({ type: 'contenthash', pointer: { kind: 'swarm', cid: referenceCid(reference) }, provenance: { via: 'chain', block: 100, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } })

function stage (options: { readonly beforeMount?: () => Promise<void>, readonly holdMounts?: true, readonly sourceName?: string } = {}) {
  let clock = 0
  const lines: string[] = []
  const store = new Map<string, Uint8Array>()
  const root = buildSite(SITE, store)
  const swarm = fakeSwarm(store)
  const gatherer = createSwarmGatherer({ fetch: swarm.fetch, endpoints: [A], feedIndexes: noFeeds, now: () => clock, ...options })
  const report = (line: string): void => { lines.push(line) }
  return { gatherer, root, lines, report, advance: (ms: number) => { clock += ms } }
}

async function readAll (site: MountedSite, advance: () => void): Promise<void> {
  for (const path of ['/index.html', '/style.css', '/app.js']) {
    const file = await site.open(path)
    for await (const _ of file.body) advance()
  }
}

describe('what the Swarm gatherer reports of a load', () => {
  it('counts the chunks it checks, names the node and not its address, and ends at the last count', async () => {
    const { gatherer, root, lines, report, advance } = stage()
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    await readAll(site, () => { advance(300) })
    expect(lines.at(-1)).toMatch(/^Orivon's Swarm node: .+, \d+ chunks checked$/)
    expect(lines.join('\n')).not.toContain(A)
    expect(lines.join('\n')).not.toMatch(/https:|\?/)
  })

  it('reports at most every 250 ms, and the last count at the end of a read', async () => {
    const { gatherer, root, lines, report } = stage()
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    await readAll(site, () => {})
    const chunks = Number(/(\d+) chunks? checked$/.exec(lines.at(-1) ?? '')?.[1])
    expect(chunks).toBeGreaterThan(3)
    // The clock never moved: the first chunk was said at once, and the rest as each read ended.
    expect(lines.length).toBeLessThan(chunks)
  })

  it('names a source it was given a name for', async () => {
    const { gatherer, root, lines, report } = stage({ sourceName: 'My Swarm server' })
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    await readAll(site, () => {})
    expect(lines.at(-1)).toMatch(/^My Swarm server: /)
  })

  it('says it waits for the node while the node is still starting, and says it once', async () => {
    let release!: () => void
    const starting = new Promise<void>((resolve) => { release = resolve })
    const { gatherer, root, lines, report } = stage({ beforeMount: async () => { await starting }, holdMounts: true })
    const mounting = gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
    expect(lines).toEqual(["Waiting for Orivon's Swarm node to start"])
    release()
    await mounting
    expect(lines.filter((line) => line.startsWith('Waiting for'))).toHaveLength(1)
    expect(lines.length).toBeGreaterThan(1)
  })

  it('does not leave the wait as its last word when the node was quick', async () => {
    const { gatherer, root, lines, report } = stage({ beforeMount: async () => {}, holdMounts: true })
    await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    expect(lines.at(-1)).toMatch(/chunks? checked$/)
  })

  it('reports nothing when nobody watches the load', async () => {
    const { gatherer, root } = stage()
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site')
    await readAll(site, () => {})
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
  })
})

describe('what the Swarm gatherer reports of the read of a page\'s document', () => {
  async function drained (site: MountedSite, path: string, onPage?: (line: string) => void): Promise<void> {
    const file = await site.open(path, undefined, undefined, onPage)
    for await (const _ of file.body) { /* drained */ }
  }

  it('says the chunks of a read it is handed a report for to that report, and to the mount\'s none', async () => {
    const { gatherer, root, lines, report } = stage()
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    const mounted = [...lines]
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) })
    expect(onPage.at(-1)).toMatch(/^Orivon's Swarm node: .+, \d+ chunks? checked$/)
    expect(onPage.join('\n')).not.toMatch(/https:|\?/)
    expect(lines).toEqual(mounted)
  })

  it('does not count into a read\'s report the chunks that the page\'s other files check', async () => {
    const { gatherer, root } = stage()
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site')
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) })
    const said = [...onPage]
    await drained(site, '/style.css')
    await drained(site, '/app.js')
    expect(onPage).toEqual(said)
  })
})
