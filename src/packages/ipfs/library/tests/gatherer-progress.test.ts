import { describe, expect, it } from 'vitest'
import { fixedSize } from 'ipfs-unixfs-importer/chunker'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import type { MountedSite } from '../../../../protocols/resolution/providers.js'
import { createIpfsGatherer } from '../gatherer.js'
import { memorySequenceStore } from '../ipns.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'
import { ipfsContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const A = 'https://a.gateway'
const B = 'https://b.gateway'
/** A page of two files under a directory; the document is three 8-byte chunks, so reading it checks five blocks: the directory, the file's node and its chunks. */
const dag = await buildDag({ 'index.html': '01234567' + '89abcdef' + 'ghijklmn', 'app.js': 'run()' }, { chunker: fixedSize({ chunkSize: 8 }) })
/** One document of twelve distinct chunks: fourteen blocks with the directory's. */
const long = await buildDag({ 'index.html': Array.from({ length: 12 }, (_, at) => String(at).padStart(8, '0')).join('') }, { chunker: fixedSize({ chunkSize: 8 }) })

const record = (of = dag): NameRecord => ({ type: 'contenthash', pointer: ipfsContent(of.root.toString()), provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } })

/** A clock the test moves, and every line the gatherer reports. */
function stage (options: { readonly gateways?: readonly string[], readonly localNode?: boolean, readonly of?: typeof dag } = {}) {
  let clock = 1_000
  const lines: string[] = []
  const report = (line: string): void => { lines.push(line) }
  const gateways = fakeGateways((options.of ?? dag).blocks)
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

/** Opens `path` with the report a page step would hand the document, and reads it to the end. */
async function drained (site: Pick<MountedSite, 'open'>, path: string, onPage?: (line: string) => void, advance?: () => void): Promise<void> {
  const file = await site.open(path, undefined, undefined, onPage)
  for await (const _ of file.body) advance?.()
}

const checkedOf = (lines: readonly string[]): number[] => lines.map((line) => Number(/(\d+) blocks? checked$/.exec(line)?.[1]))

describe('what the IPFS gatherer reports of a mount', () => {
  it('names the gateway it asks for the first block, and counts that block, when another row is waiting', async () => {
    const { gatherer, lines, report } = stage({ gateways: [A] })
    await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report, fallback: true })
    expect(lines[0]).toBe('Asking public gateways for the first block')
    expect(lines.at(-1)).toMatch(/^a\.gateway: .+, 1 block checked$/)
    expect(lines.join('\n')).not.toMatch(/https:|\?|\/ipfs\//)
  })

  it('says nothing more once it is mounted, whatever is read with no report of its own', async () => {
    const { gatherer, lines, report, advance } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report, fallback: true })
    const said = [...lines]
    advance(1_000)
    await drained(site, '/index.html', undefined, () => { advance(300) })
    await drained(site, '/app.js')
    expect(lines).toEqual(said)
  })

  it('reports nothing, and fetches the same, when nobody watches the load', async () => {
    const { gatherer } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site')
    await drained(site, '/index.html')
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
  })
})

describe('what the IPFS gatherer reports of the read of a page\'s document', () => {
  it('names the gateway it asks and ends at the blocks the read has checked', async () => {
    const { gatherer, report, advance } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) }, () => { advance(300) })
    expect(onPage.length).toBeGreaterThan(1)
    expect(onPage.at(-1)).toMatch(/^a\.gateway: .+, 5 blocks checked$/)
    expect(onPage.every((line) => line.startsWith('a.gateway: '))).toBe(true)
    expect(onPage.join('\n')).not.toMatch(/https:|\?|\/ipfs\//)
  })

  it('says the blocks of a read it is handed a report for to that report, and to the mount\'s none', async () => {
    const { gatherer, lines, report } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) })
    expect(onPage.at(-1)).toMatch(/^a\.gateway: .+, 5 blocks checked$/)
    expect(lines).toEqual([])
  })

  it('changes nothing when the same line is reported twice', async () => {
    const { gatherer, report, advance } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) }, () => { advance(300) })
    expect(new Set(onPage).size).toBe(onPage.length)
    const said = [...onPage]
    // Every block is kept for this site now: reading the file again checks none, so the line stays as it was.
    advance(1_000)
    await drained(site, '/index.html', (line) => { onPage.push(line) }, () => { advance(300) })
    expect(onPage).toEqual(said)
  })

  it('says the first block at once, then a count only as each part of the read ends, while the clock stands still', async () => {
    const { gatherer, report } = stage({ gateways: [A], of: long })
    const site = await gatherer.mount('vitalik.eth', [record(long)], undefined, 'site', { report })
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) })
    // Fourteen blocks arrive and none is a line of its own: the first block, the two the open checked, and the whole count at the end.
    expect(checkedOf(onPage)).toEqual([1, 2, 14])
  })

  it('names the node, not its address, when the source is the node Orivon runs', async () => {
    const { gatherer, report, advance } = stage({ gateways: ['http://127.0.0.1:5001'], localNode: true })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) }, () => { advance(300) })
    expect(onPage.at(-1)).toMatch(/^Orivon's IPFS node: .+, 5 blocks checked$/)
    expect(onPage.join('\n')).not.toContain('127.0.0.1')
  })

  it('says which gateway sent the blocks when several are asked', async () => {
    const { gatherer, report, advance } = stage({ gateways: [A, B] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) }, () => { advance(300) })
    expect(onPage.at(-1)).toMatch(/^(a|b)\.gateway: .+, 5 blocks checked$/)
  })

  it('counts each read it is handed a report for from nothing, and not the blocks a read before it kept', async () => {
    const { gatherer, report } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site', { report })
    await drained(site, '/index.html', () => {})
    const second: string[] = []
    await drained(site, '/app.js', (line) => { second.push(line) })
    // The directory's block is kept for this site now, so only the file's own block is checked.
    expect(second.at(-1)).toMatch(/, 1 block checked$/)
  })

  it('does not count into a read\'s report the blocks that the page\'s other files check', async () => {
    const { gatherer } = stage({ gateways: [A] })
    const site = await gatherer.mount('vitalik.eth', [record()], undefined, 'site')
    const onPage: string[] = []
    await drained(site, '/index.html', (line) => { onPage.push(line) })
    const said = [...onPage]
    await drained(site, '/app.js')
    await drained(site, '/index.html')
    expect(onPage).toEqual(said)
  })
})
