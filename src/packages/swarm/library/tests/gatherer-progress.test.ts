import { describe, expect, it } from 'vitest'
import type { MountedSite } from '../../../../protocols/resolution/providers.js'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { SWARM_SOURCE_NAME } from '../../integration/declaration.js'
import { createSwarmGatherer } from '../gatherer.js'
import { referenceCid } from '../reference.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import type { FeedIndexStore } from '../feed.js'
import { A, fakeSwarm } from './swarm.test-helpers.js'
import { swarmContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const SITE = { 'index.html': '<h1>home</h1>', 'style.css': 'body{}', 'app.js': 'run()' }
const noFeeds: FeedIndexStore = { highest: () => undefined, record: () => {} }

const recordFor = (reference: string): NameRecord => ({ type: 'contenthash', pointer: swarmContent(referenceCid(reference)), provenance: { via: 'chain', block: 100, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } })

/** A file of twelve chunks, each a byte of its own, so that none is stored once for two. */
const LONG = Uint8Array.from({ length: 12 * 4096 }, (_, at) => 1 + Math.floor(at / 4096))

/** The gatherer is given the name the Swarm package's own row gives its node (`reader/row.ts` does the same), unless a case says it has none. */
function stage (options: { readonly beforeMount?: () => Promise<void>, readonly holdMounts?: true, readonly sourceName?: string, readonly unnamed?: true, readonly site?: Record<string, string | Uint8Array> } = {}) {
  let clock = 0
  const lines: string[] = []
  const store = new Map<string, Uint8Array>()
  const root = buildSite(options.site ?? SITE, store)
  const swarm = fakeSwarm(store)
  const { site: _site, unnamed, ...gathering } = options
  const gatherer = createSwarmGatherer({ fetch: swarm.fetch, endpoints: [A], feedIndexes: noFeeds, now: () => clock, ...(unnamed === true ? {} : { sourceName: SWARM_SOURCE_NAME }), ...gathering })
  const report = (line: string): void => { lines.push(line) }
  return { gatherer, root, lines, report, advance: (ms: number) => { clock += ms } }
}

/** Opens `path` with the report a page step would hand the document, and reads it to the end. */
async function drained (site: Pick<MountedSite, 'open'>, path: string, onPage?: (line: string) => void, advance?: () => void): Promise<void> {
  const file = await site.open(path, undefined, undefined, onPage)
  for await (const _ of file.body) advance?.()
}

const checkedOf = (lines: readonly string[]): number[] => lines.filter((line) => /chunks? checked$/.test(line)).map((line) => Number(/(\d+) chunks? checked$/.exec(line)?.[1]))

describe('what the Swarm gatherer reports of a mount', () => {
  it('counts the chunks it checks, names the node and not its address, and ends at the last count', async () => {
    const { gatherer, root, lines, report } = stage()
    await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    expect(lines[0]).toBe("Reading the site's index from Orivon's Swarm node")
    expect(lines.at(-1)).toMatch(/^Orivon's Swarm node: .+, \d+ chunks? checked$/)
    expect(lines.join('\n')).not.toContain(A)
    expect(lines.join('\n')).not.toMatch(/https:|\?/)
  })

  it('calls the node "your Swarm node" when it was given no name, in the line that names it and in the wait', async () => {
    const { gatherer, root, lines, report } = stage({ unnamed: true })
    await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    expect(lines[0]).toBe("Reading the site's index from your Swarm node")
    expect(lines.at(-1)).toMatch(/^your Swarm node: .+, \d+ chunks? checked$/)
    let release!: () => void
    const starting = new Promise<void>((resolve) => { release = resolve })
    const waiting = stage({ unnamed: true, beforeMount: async () => { await starting }, holdMounts: true })
    const mounting = waiting.gatherer.mount('site.eth', [recordFor(waiting.root)], undefined, 'site', { report: waiting.report })
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
    expect(waiting.lines).toEqual(['Waiting for your Swarm node to start'])
    release()
    await mounting
  })

  it('names a source it was given a name for', async () => {
    const { gatherer, root, lines, report } = stage({ sourceName: 'My Swarm server' })
    await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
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

  it('says nothing more once it is mounted, whatever is read with no report of its own', async () => {
    const { gatherer, root, lines, report, advance } = stage()
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    const said = [...lines]
    advance(1_000)
    for (const path of ['/index.html', '/style.css', '/app.js']) await drained(site, path, undefined, () => { advance(300) })
    expect(lines).toEqual(said)
  })

  it('reports nothing when nobody watches the load', async () => {
    const { gatherer, root } = stage()
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site')
    await drained(site, '/index.html')
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
  })
})

describe('what the Swarm gatherer reports of the read of a page\'s document', () => {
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

  it('says the first chunk at once, then a count only as each part of the read ends, while the clock stands still', async () => {
    const { gatherer, root, report } = stage({ site: { 'index.html': LONG } })
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) })
    // Fourteen chunks arrive (the file's node, its twelve chunks, and the manifest node that names it) and none is a line of its own.
    expect(checkedOf(onPage)).toEqual([1, 2, 14])
  })

  it('counts each read it is handed a report for from nothing', async () => {
    const { gatherer, root, report } = stage()
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    const first: string[] = []
    const second: string[] = []
    await drained(site, '/index.html', (line) => { first.push(line) })
    await drained(site, '/style.css', (line) => { second.push(line) })
    expect(checkedOf(first)[0]).toBe(1)
    expect(checkedOf(second)[0]).toBe(1)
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

  it('says the node is still starting to the read that waits for it, and to no other report', async () => {
    let release!: () => void
    let asks = 0
    const starting = new Promise<void>((resolve) => { release = resolve })
    const { gatherer, root, lines, report } = stage({ beforeMount: async () => { if (++asks > 1) await starting } })
    // The first mount keeps the site's index for this partition, so the second needs no node to be mounted.
    await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report: () => {} })
    const site = await gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report })
    const mounted = [...lines]
    const onPage: string[] = []
    const reading = drained(site, '/index.html', (line) => { onPage.push(line) })
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
    expect(onPage).toEqual(["Waiting for Orivon's Swarm node to start"])
    release()
    await reading
    expect(onPage.filter((line) => line.startsWith('Waiting for'))).toHaveLength(1)
    expect(lines).toEqual(mounted)
  })
})
