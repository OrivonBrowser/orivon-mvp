import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../resolution/records.js'
import type { MountedSite } from '../../resolution/providers.js'
import { createIpfsGatherer } from '../gatherer.js'
import { memorySequenceStore } from '../ipns.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'

const A = 'https://a.gateway'
const B = 'https://b.gateway'
/** Four files under a directory: five blocks in all. */
const dag = await buildDag({ 'index.html': '<h1>site</h1>', 'app.js': 'run()', 'style.css': 'body{}', 'logo.svg': '<svg/>' })

const record = (): NameRecord => ({ type: 'contenthash', pointer: { kind: 'ipfs', cid: dag.root.toString() }, provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } })

/** A clock the test moves, and every line the gatherer reports with the time it was reported. */
function stage (options: { readonly gateways?: readonly string[], readonly localNode?: boolean } = {}) {
  let clock = 1_000
  const lines: string[] = []
  const report = (line: string): void => { lines.push(line) }
  const gateways = fakeGateways(dag.blocks)
  const gatherer = createIpfsGatherer({
    fetch: gateways.fetch,
    gateways: options.gateways ?? [A, B],
    resolveTxt: async () => [],
    ipnsSequences: memorySequenceStore(),
    now: () => clock,
    ...(options.localNode === true && { localNode: true })
  })
  return { gatherer, lines, report, advance: (ms: number) => { clock += ms } }
}

async function readAll (site: MountedSite, advance: (() => void) | undefined): Promise<void> {
  for (const path of ['/index.html', '/app.js', '/style.css', '/logo.svg']) {
    const file = await site.open(path)
    for await (const _ of file.body) advance?.()
  }
}

describe('what the IPFS gatherer reports of a load', () => {
  it('names the gateway it asks and ends at the blocks it has checked', async () => {
    const { gatherer, lines, report, advance } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    await readAll(site, () => { advance(300) })
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.at(-1)).toMatch(/^a\.gateway: .+, 5 blocks checked$/)
    expect(lines.every((line) => line.startsWith('a.gateway: '))).toBe(true)
    expect(lines.join('\n')).not.toMatch(/https:|\?|\/ipfs\//)
  })

  it('changes nothing when the same line is reported twice', async () => {
    const { gatherer, lines, report, advance } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    await readAll(site, () => { advance(300) })
    expect(new Set(lines).size).toBe(lines.length)
    const said = [...lines]
    // Every block is kept for this site now: reading the files again checks none, so the line stays as it was.
    advance(1_000)
    await readAll(site, () => { advance(300) })
    expect(lines).toEqual(said)
  })

  it('reports at most every 250 ms while blocks arrive, and the last count at the end of the read', async () => {
    const { gatherer, lines, report } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    await readAll(site, undefined)
    // The clock never moved: the first block was said at once, the rest only when each read ended.
    expect(lines[0]).toMatch(/, 1 block checked$/)
    expect(lines.at(-1)).toMatch(/, 5 blocks checked$/)
    expect(lines.length).toBeLessThanOrEqual(5)
  })

  it('names the node, not its address, when the source is the node Orivon runs', async () => {
    const { gatherer, lines, report, advance } = stage({ gateways: ['http://127.0.0.1:5001'], localNode: true })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    await readAll(site, () => { advance(300) })
    expect(lines.at(-1)).toMatch(/^Orivon's IPFS node: .+, 5 blocks checked$/)
    expect(lines.join('\n')).not.toContain('127.0.0.1')
  })

  it('says which gateway sent the blocks when several are asked', async () => {
    const { gatherer, lines, report, advance } = stage({ gateways: [A, B] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    await readAll(site, () => { advance(300) })
    expect(lines.at(-1)).toMatch(/^(a|b)\.gateway: .+, 5 blocks checked$/)
  })

  it('reports nothing, and fetches the same, when nobody watches the load', async () => {
    const { gatherer } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site')
    await readAll(site, undefined)
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
  })
})
