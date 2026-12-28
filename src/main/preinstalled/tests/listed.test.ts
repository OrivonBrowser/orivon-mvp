// test:changed reads resources/preinstalled-sites/
// The sites a run lists and where each is read from: the packet store folder of each, with the hash the build embedded, and nothing for a site the build embedded no folder for.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration } from '../../integrations/tests/install-rig.js'
import { digestOf } from '../../integrations/icon-vetting.js'
import { pngOf } from '../../integrations/tests/icon-fixtures.js'
import { isOfferedOnly, listSites, listedDeclarations, listedPackagesOf, listedSites, pairedNamesOf, readListed, shelfPackagesOf } from '../listed.js'
import type { ListedSite } from '../listed.js'
import { NO_LOOK } from '../look.js'
import { PREINSTALLED_PACKETS, PREINSTALLED_SITES } from '../../../packages/preinstalled.js'
import { checkSnapshot } from '../snapshot.js'
import { siteStore } from '../store.js'
import { PUBLISHER, listedFrom } from './site-fixture.js'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
const storeDir = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-store-'))
  folders.push(folder)
  return folder
}

const [vendored] = PREINSTALLED_SITES
if (vendored === undefined) throw new Error('this build lists no vendored site to read')
const store = siteStore(vendored.folder)

describe('the sites a run lists', () => {
  it('read a vendored site from its folder of the packet store, and refuse the files when one changed or is missing', async () => {
    const dir = storeDir()
    cpSync(join(process.cwd(), 'resources/preinstalled-sites', vendored.folder), join(dir, store), { recursive: true })
    const [listed] = listSites([], [vendored], [{ store, bundleHash: vendored.bundleHash, namespaces: [], look: NO_LOOK, declarations: [] }], dir).sites
    expect(listed?.site).toEqual(vendored)
    const files = await listed?.read?.()
    expect([...(await checkSnapshot(listed!.site, files!)).keys()]).toContain('/.well-known/orivon.json')
    writeFileSync(join(dir, store, 'index.html'), '<!doctype html><title>changed</title>')
    await expect(checkSnapshot(listed!.site, (await listed?.read?.())!)).rejects.toThrow(/hash to sha256:[0-9a-f]+, not the/)
  })

  it('check a package against the hash the build embedded for it, not the one a list holds', async () => {
    const packet: PacketListing = { name: 'fixture', address: 'fixture.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    const embedded = `sha256:${'c'.repeat(64)}`
    const [listed] = listSites([packet], [], [{ store: 'fixture', bundleHash: embedded, namespaces: ['.fix'], look: NO_LOOK, declarations: [] }], storeDir()).packets
    expect(listed?.site).toEqual({ address: 'fixture.orivon.eth', folder: 'fixture', ids: ['trade'], bundleHash: embedded, publisher: PUBLISHER })
    await expect(listed?.read?.()).rejects.toThrow(/ENOENT/)
  })

  it('vouch for a packet read from the packet store the build embedded, and for none the build embedded no folder for', () => {
    const packet: PacketListing = { name: 'fixture', address: 'fixture.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    const embedded = `sha256:${'c'.repeat(64)}`
    const [listed] = listSites([packet], [], [{ store: 'fixture', bundleHash: embedded, namespaces: [], look: NO_LOOK, declarations: [] }], storeDir()).packets
    expect(listed?.fromBuild).toBe(true)
    expect(listSites([packet], [], [], storeDir()).packets[0]?.fromBuild).toBeUndefined()
  })

  it('have no way to read a site the build embedded no folder for', () => {
    const packet: PacketListing = { name: 'fixture', address: 'fixture.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    const listed = listSites([packet], [vendored], [], storeDir())
    expect([...listed.packets, ...listed.sites].map((each) => each.read)).toEqual([undefined, undefined])
  })

  it('are the vendored sites and the listed packages of this build, with none readable when the build embedded none', () => {
    const { packets, sites } = listedSites({})
    expect(packets.map((listed) => listed.site.folder)).toEqual(PREINSTALLED_PACKETS.map((packet) => packet.name))
    expect(sites.map((listed) => listed.site.folder)).toEqual(PREINSTALLED_SITES.map((site) => site.folder))
    expect([...packets, ...sites].every((listed) => listed.read === undefined)).toBe(true)
  })

  it('keep a folder of the packet store apart for each package and each vendored site', () => {
    expect(new Set([...PREINSTALLED_PACKETS.map((packet) => packet.name), ...PREINSTALLED_SITES.map((site) => siteStore(site.folder))]).size).toBe(PREINSTALLED_PACKETS.length + PREINSTALLED_SITES.length)
  })
})

describe('the package names the packets pair with their origins', () => {
  const packet: PacketListing = { name: 'fixture', address: 'fixture.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
  const [listed] = listSites([packet], [], [], '/nowhere').packets
  const paired = pairedNamesOf(listed === undefined ? [] : [listed])

  it('are orivon.<name> and the origin of the packet\'s address, and nothing else', () => {
    expect(paired('orivon.fixture', 'https://fixture.orivon.eth')).toBe(true)
    expect(paired('orivon.fixture', 'https://evil.example')).toBe(false)
    expect(paired('orivon.fixture', 'https://fixture.orivon.eth:8443')).toBe(false)
    expect(paired('orivon.other', 'https://fixture.orivon.eth')).toBe(false)
    expect(paired('fixture', 'https://fixture.orivon.eth')).toBe(false)
  })

  it('pair nothing for a packet whose address is none a site can have', () => {
    const bad = listSites([{ ...packet, address: 'not an address' }], [], [], '/nowhere')
    expect(pairedNamesOf(bad.packets)('orivon.fixture', 'https://fixture.orivon.eth')).toBe(false)
    expect(listedPackagesOf(bad.packets)).toEqual([])
  })

  it('are listed with the manifest\'s own name for each package as the build embedded it, from the list alone', () => {
    expect(listedPackagesOf(listed === undefined ? [] : [listed])).toEqual([{ name: 'orivon.fixture', origin: 'https://fixture.orivon.eth' }])
    const [named] = listSites([packet], [], [{ store: 'fixture', bundleHash: 'a'.repeat(64), namespaces: [], look: { names: ['Fixture package', 'Trade'], marks: [], words: [] }, declarations: [] }], '/nowhere').packets
    expect(listedPackagesOf(named === undefined ? [] : [named])).toEqual([{ name: 'orivon.fixture', origin: 'https://fixture.orivon.eth', title: 'Fixture package' }])
  })

  it('stay the ones the profile added: a packet the record does not say was added, or was refused, is no package of the profile', () => {
    const second: PacketListing = { ...packet, name: 'second', address: 'second.orivon.eth' }
    const both = listSites([packet, second], [], [], '/nowhere').packets
    expect(shelfPackagesOf(both, (origin) => origin === 'https://second.orivon.eth', true)).toEqual([{ name: 'orivon.second', origin: 'https://second.orivon.eth' }])
    expect(shelfPackagesOf(both, () => false, true)).toEqual([])
  })

  it('hold a packet whose every listed integration runs a program before it is ever added, with its summary, and in a private session only once added', () => {
    const program = { type: 'network-node', id: 'trade', name: 'Chat', codes: ['LLM_0_1'], entry: 'node.html', capabilities: { native: { programs: [{ name: 'tool', title: 'Tool', file: 'tool', commands: { run: [] } }] } } } as unknown as Integration
    const carried = (declarations: readonly Integration[]) => listSites([packet], [], [{ store: 'fixture', bundleHash: 'a'.repeat(64), namespaces: [], look: NO_LOOK, declarations, info: { summary: 'Answers.' } }], '/nowhere').packets
    const offered = carried([program])
    expect(offered.map(isOfferedOnly)).toEqual([true])
    expect(shelfPackagesOf(offered, () => false, true)).toEqual([{ name: 'orivon.fixture', origin: 'https://fixture.orivon.eth', summary: 'Answers.' }])
    expect(shelfPackagesOf(offered, () => false, false)).toEqual([])
    // A packet that also lists an integration a start adds, or whose declarations the build did not embed, is a start's to add.
    expect(carried([program, searchDeclaration()]).map(isOfferedOnly)).toEqual([false])
    expect(carried([]).map(isOfferedOnly)).toEqual([false])
  })
})

describe('the list a spec hands a test build', () => {
  const made: string[] = []
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
    for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
  })

  it('names packets and sites apart, each read from its folder, and pairs a packet\'s name with its origin', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-seam-'))
    made.push(folder)
    mkdirSync(join(folder, 'packet'))
    mkdirSync(join(folder, 'site'))
    writeFileSync(join(folder, 'packet', 'index.html'), 'packet')
    writeFileSync(join(folder, 'site', 'index.html'), 'site')
    const entry = (name: string, directory: string) => ({ site: { address: `${name}.orivon.eth`, folder: name, ids: ['trade'], bundleHash: `sha256:${'d'.repeat(64)}`, publisher: PUBLISHER }, directory: join(folder, directory) })
    const file = join(folder, 'list.json')
    writeFileSync(file, JSON.stringify({ packets: [entry('fixture', 'packet')], sites: [entry('vendored', 'site')] }))
    vi.resetModules()
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const seamed = await import('../listed.js')
    const { packets, sites } = seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: file })
    expect(packets.map((each) => each.site.folder)).toEqual(['fixture'])
    expect(sites.map((each) => each.site.folder)).toEqual(['vendored'])
    expect([...(await packets[0]?.read?.() ?? new Map()).keys()]).toEqual(['/index.html'])
    expect(seamed.pairedNamesOf(packets)('orivon.fixture', 'https://fixture.orivon.eth')).toBe(true)
  })

  it('lists the packets of the build with no seam, and the vendored sites only when the seam asks', async () => {
    const packet: PacketListing = { name: 'compiled', address: 'compiled.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    vi.resetModules()
    vi.doMock('../../../packages/preinstalled.js', () => ({ PREINSTALLED_PACKETS: [packet], PREINSTALLED_SITES }))
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const seamed = await import('../listed.js')
    const bare = seamed.listedSites({})
    expect(bare.packets.map((each) => each.site.folder)).toEqual(['compiled'])
    expect(bare.sites).toEqual([])
    expect(seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: '  ' })).toEqual(bare)
    const all = seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: 'list' })
    expect(all.packets.map((each) => each.site.folder)).toEqual(['compiled'])
    expect(all.sites.map((each) => each.site.folder)).toEqual(PREINSTALLED_SITES.map((site) => site.folder))
    vi.doUnmock('../../../packages/preinstalled.js')
  })

  it('vouches for the build\'s packets, unless the test build asks for every check', async () => {
    const packet: PacketListing = { name: 'compiled', address: 'compiled.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    vi.resetModules()
    vi.doMock('../../../packages/preinstalled.js', () => ({ PREINSTALLED_PACKETS: [packet], PREINSTALLED_SITES }))
    vi.doMock('../embedded.js', () => ({ embeddedPackets: () => [{ store: 'compiled', bundleHash: `sha256:${'c'.repeat(64)}`, namespaces: [], look: NO_LOOK }, { store, bundleHash: `sha256:${'d'.repeat(64)}`, namespaces: [], look: NO_LOOK, declarations: [] }] }))
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const seamed = await import('../listed.js')
    expect(seamed.listedSites({}).packets.map((each) => each.fromBuild)).toEqual([true])
    expect(seamed.listedSites({ ORIVON_TEST_PACKET_CHECKS: ' full ' }).packets.map((each) => each.fromBuild)).toEqual([undefined])
    expect(seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: 'list' }).sites.map((each) => each.fromBuild)).toEqual(PREINSTALLED_SITES.map(() => undefined))
    expect(seamed.listedSites({ ORIVON_TEST_PACKET_CHECKS: 'full', ORIVON_TEST_PREINSTALLED_SITES: 'list' }).sites.map((each) => each.fromBuild)).toEqual(PREINSTALLED_SITES.map(() => undefined))
    expect(seamed.listedSites({ ORIVON_TEST_PACKET_CHECKS: 'other' }).packets.map((each) => each.fromBuild)).toEqual([true])
    vi.doUnmock('../../../packages/preinstalled.js')
    vi.doUnmock('../embedded.js')
  })

  it('keeps the packets of the build when a file lists only sites, and adds none when its packets are empty', async () => {
    const packet: PacketListing = { name: 'compiled', address: 'compiled.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    const folder = mkdtempSync(join(tmpdir(), 'orivon-seam-'))
    made.push(folder)
    mkdirSync(join(folder, 'site'))
    writeFileSync(join(folder, 'site', 'index.html'), 'site')
    const site = { site: { address: 'vendored.orivon.eth', folder: 'vendored', ids: ['trade'], bundleHash: `sha256:${'d'.repeat(64)}`, publisher: PUBLISHER }, directory: join(folder, 'site') }
    const file = join(folder, 'list.json')
    vi.resetModules()
    vi.doMock('../../../packages/preinstalled.js', () => ({ PREINSTALLED_PACKETS: [packet], PREINSTALLED_SITES }))
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const seamed = await import('../listed.js')
    writeFileSync(file, JSON.stringify({ sites: [site] }))
    const sitesOnly = seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: file })
    expect(sitesOnly.packets.map((each) => each.site.folder)).toEqual(['compiled'])
    expect(sitesOnly.sites.map((each) => each.site.folder)).toEqual(['vendored'])
    writeFileSync(file, JSON.stringify({ packets: [], sites: [site] }))
    expect(seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: file }).packets).toEqual([])
    vi.doUnmock('../../../packages/preinstalled.js')
  })

  it('puts a swapped packet in the place of the build\'s packet of the same folder, keeps the others in order, and adds no package the build lacks', async () => {
    const compiled = (name: string): PacketListing => ({ name, address: `${name}.orivon.eth`, ids: ['trade'], publisher: PUBLISHER })
    const folder = mkdtempSync(join(tmpdir(), 'orivon-seam-'))
    made.push(folder)
    mkdirSync(join(folder, 'swapped'))
    writeFileSync(join(folder, 'swapped', 'index.html'), 'swapped')
    const entry = (name: string) => ({ site: { address: `${name}.orivon.eth`, folder: name, ids: ['other'], bundleHash: `sha256:${'d'.repeat(64)}`, publisher: PUBLISHER }, directory: join(folder, 'swapped') })
    const file = join(folder, 'list.json')
    vi.resetModules()
    vi.doMock('../../../packages/preinstalled.js', () => ({ PREINSTALLED_PACKETS: [compiled('first'), compiled('middle'), compiled('last')], PREINSTALLED_SITES }))
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const seamed = await import('../listed.js')
    writeFileSync(file, JSON.stringify({ swap: [entry('middle'), entry('unlisted')] }))
    const { packets, sites } = seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: file })
    expect(packets.map((each) => each.site.folder)).toEqual(['first', 'middle', 'last'])
    expect(packets.map((each) => each.site.ids)).toEqual([['trade'], ['other'], ['trade']])
    expect([...(await packets[1]?.read?.() ?? new Map()).keys()]).toEqual(['/index.html'])
    expect(sites).toEqual([])
    // A `packets` key still stands in for every packet of the build, and a swap beside it changes nothing.
    writeFileSync(file, JSON.stringify({ packets: [entry('only')], swap: [entry('middle')] }))
    expect(seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: file }).packets.map((each) => each.site.folder)).toEqual(['only'])
    vi.doUnmock('../../../packages/preinstalled.js')
  })

  it('keeps only the build\'s packets of the folders an `only` key names, in the build\'s order, each adding the ids listed for it, and a swap still takes the place of one of them', async () => {
    const compiled = (name: string): PacketListing => ({ name, address: `${name}.orivon.eth`, ids: ['trade', 'node'], publisher: PUBLISHER })
    const folder = mkdtempSync(join(tmpdir(), 'orivon-seam-'))
    made.push(folder)
    mkdirSync(join(folder, 'swapped'))
    writeFileSync(join(folder, 'swapped', 'index.html'), 'swapped')
    const entry = (name: string) => ({ site: { address: `${name}.orivon.eth`, folder: name, ids: ['other'], bundleHash: `sha256:${'d'.repeat(64)}`, publisher: PUBLISHER }, directory: join(folder, 'swapped') })
    const file = join(folder, 'list.json')
    vi.resetModules()
    vi.doMock('../../../packages/preinstalled.js', () => ({ PREINSTALLED_PACKETS: [compiled('first'), compiled('middle'), compiled('last')], PREINSTALLED_SITES }))
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const seamed = await import('../listed.js')
    const listed = (): ReadonlyArray<{ folder: string, ids: readonly string[] }> => seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: file }).packets.map((each) => ({ folder: each.site.folder, ids: each.site.ids }))
    // The build's order, not the order of the names, and a name the build does not list adds no package. An empty list of ids adds every id of the packet, and a list adds just those.
    writeFileSync(file, JSON.stringify({ only: { last: [], first: ['trade'], unlisted: [] } }))
    expect(listed()).toEqual([{ folder: 'first', ids: ['trade'] }, { folder: 'last', ids: ['trade', 'node'] }])
    writeFileSync(file, JSON.stringify({ only: {} }))
    expect(listed()).toEqual([])
    writeFileSync(file, JSON.stringify({ only: { middle: [], last: ['node'] }, swap: [entry('middle')] }))
    expect(listed()).toEqual([{ folder: 'middle', ids: ['other'] }, { folder: 'last', ids: ['node'] }])
    // A `packets` key still stands in for every packet of the build, `only` or not.
    writeFileSync(file, JSON.stringify({ packets: [entry('fixture')], only: { first: [] } }))
    expect(listed()).toEqual([{ folder: 'fixture', ids: ['other'] }])
    vi.doUnmock('../../../packages/preinstalled.js')
  })

  it('adds the packets an `alsoPackets` key names after the build\'s own, which a `packets` key stands in for', async () => {
    const packet: PacketListing = { name: 'compiled', address: 'compiled.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    const folder = mkdtempSync(join(tmpdir(), 'orivon-seam-'))
    made.push(folder)
    mkdirSync(join(folder, 'packet'))
    writeFileSync(join(folder, 'packet', 'index.html'), 'packet')
    const entry = { site: { address: 'fixture.orivon.eth', folder: 'fixture', ids: ['trade'], bundleHash: `sha256:${'d'.repeat(64)}`, publisher: PUBLISHER }, directory: join(folder, 'packet') }
    const file = join(folder, 'list.json')
    vi.resetModules()
    vi.doMock('../../../packages/preinstalled.js', () => ({ PREINSTALLED_PACKETS: [packet], PREINSTALLED_SITES }))
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const seamed = await import('../listed.js')
    writeFileSync(file, JSON.stringify({ alsoPackets: [entry] }))
    const added = seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: file })
    expect(added.packets.map((each) => each.site.folder)).toEqual(['compiled', 'fixture'])
    expect([...(await added.packets[1]?.read?.() ?? new Map()).keys()]).toEqual(['/index.html'])
    writeFileSync(file, JSON.stringify({ packets: [entry] }))
    expect(seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: file }).packets.map((each) => each.site.folder)).toEqual(['fixture'])
    vi.doUnmock('../../../packages/preinstalled.js')
  })

  it('is not read where the compiled-in flag is not set', async () => {
    vi.resetModules()
    const plain = await import('../listed.js')
    expect(plain.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: '/nowhere/list.json' }).packets).toHaveLength(PREINSTALLED_PACKETS.length)
    expect(plain.listedSites({}).sites).toHaveLength(PREINSTALLED_SITES.length)
  })
})

describe('what the packets declare', () => {
  const rigs: Array<ReturnType<typeof createRig>> = []
  afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
  const served = (): ReturnType<typeof createRig> => {
    const made = createRig({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } })
    rigs.push(made)
    return made
  }

  it('are the declarations the listing names by id, read from the checked files', async () => {
    const listed = await listedFrom(served(), ['score'])
    expect(await listedDeclarations([listed])).toEqual([scoreDeclaration()])
  })

  it('say each packet whose files could not be read or did not check, once for each read, with its folder and why, and note it for a report, and say nothing for the packets that were read or that have no files', async () => {
    const listed = await listedFrom(served(), ['score'])
    const broken = { site: { ...listed.site, folder: 'broken' }, read: async () => { throw new Error('the files are unreadable') } }
    const changed = { ...listed, site: { ...listed.site, folder: 'changed', bundleHash: `sha256:${'0'.repeat(64)}` } }
    const lines: string[] = []
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    try {
      await readListed([broken, listed, changed, { site: { ...listed.site, folder: 'nothing' }, read: undefined }], (line) => { lines.push(line) })
      expect(lines).toHaveLength(2)
      expect(lines[0]).toMatch(/broken.*the files are unreadable/)
      expect(lines[1]).toMatch(/changed.*hash to sha256:/)
      expect(lines.join('\n')).not.toMatch(/nothing|score/)
      expect(noted.map((problem) => [problem.area, problem.code, problem.detail?.split(':')[0]])).toEqual([['integration', 'packet-unread', 'broken'], ['integration', 'packet-unread', 'changed']])
      expect(noted.every((problem) => /reinstalling Orivon repairs its files/i.test(problem.summary))).toBe(true)
      lines.length = 0
      await readListed([listed], (line) => { lines.push(line) })
      expect(lines).toEqual([])
    } finally {
      setProblemNoter(() => undefined)
    }
  })

  it('say how the packets look: every name they declare and the digest of every icon and picture they carry, the integrations no listing names by id included', async () => {
    const icon = pngOf(20, 20, [9, 99, 199])
    const banner = pngOf(30, 30, [199, 99, 9])
    const made = createRig({ site: { integrations: [scoreDeclaration({ icon: 'icon.png' }), searchDeclaration()], files: { 'icon.png': icon, 'banner.png': banner }, manifest: { package: { picture: 'banner.png' } } } })
    rigs.push(made)
    const listed = await listedFrom(made, ['score'])
    const read = await readListed([listed])
    expect(read.look).toEqual({ names: ['Example App', 'Site score', 'Site search'], marks: [digestOf(icon), digestOf(banner)], words: [] })
    expect(read.declarations.map((declaration) => declaration.id)).toEqual(['score'])
  })

  it('say the `package` block of each packet\'s manifest under the name and origin the list pairs, and none for a manifest with no block or for files that could not be read', async () => {
    const block = { summary: 'Reads the fixture.', gui: 'page.html' }
    const made = createRig({ site: { integrations: [scoreDeclaration()], files: { 'page.html': '<p>page</p>' }, manifest: { package: block } } })
    rigs.push(made)
    const listed = await listedFrom(made, ['score'])
    expect(await readListed([listed])).toMatchObject({ blocks: [{ name: 'orivon.fixture', origin: ORIGIN, info: block }] })
    expect((await readListed([await listedFrom(served(), ['score'])])).blocks).toEqual([])
    const changed = { ...listed, site: { ...listed.site, bundleHash: `sha256:${'0'.repeat(64)}` } }
    expect((await readListed([changed, { site: listed.site, read: undefined }])).blocks).toEqual([])
  })

  it('read no file of a packet the build embedded the facts of: its declarations, look and `package` block are the build\'s, whatever its files are', async () => {
    const block = { summary: 'Reads the fixture.', gui: 'page.html' }
    const made = createRig({ site: { integrations: [scoreDeclaration(), searchDeclaration()], files: { 'page.html': '<p>page</p>' }, manifest: { package: block } } })
    rigs.push(made)
    const listed = await listedFrom(made, ['score'])
    const files = vi.fn(async (): Promise<ReadonlyMap<string, Uint8Array>> => { throw new Error('a file of the packet was read') })
    const look = { names: ['Example App', 'Site score'], marks: [], words: [] }
    const embedded = { namespaces: [], store: 'fixture', bundleHash: listed.site.bundleHash, look, declarations: [scoreDeclaration(), searchDeclaration()], info: block }
    const [packet] = listSites([{ name: 'fixture', address: listed.site.address, ids: ['score'], publisher: PUBLISHER }], [], [embedded], '/nowhere/packet-store').packets
    const lines: string[] = []
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    try {
      const read = await readListed([{ ...packet as ListedSite, read: files }], (line) => { lines.push(line) })
      expect(read).toEqual({ declarations: [scoreDeclaration()], look, blocks: [{ name: 'orivon.fixture', origin: ORIGIN, info: block }] })
      expect(files).not.toHaveBeenCalled()
      // The store the listing points at does not exist either, and nothing is said of it: it is never opened.
      expect(await readListed([packet as ListedSite], (line) => { lines.push(line) })).toEqual(read)
      expect(lines).toEqual([])
      expect(noted).toEqual([])
    } finally {
      setProblemNoter(() => undefined)
    }
  })

  it('keep the declarations, look and block of a packet whose files differ from the hash the build embedded, are missing or cannot be read, as the build embedded them', async () => {
    const block = { summary: 'Reads the fixture.' }
    const listed = await listedFrom(served(), ['score'])
    const look = { names: ['Example App'], marks: ['sha256:mark'], words: [] }
    const embedded = { ...listed, look, declarations: [scoreDeclaration()], info: block }
    const whole = await readListed([embedded])
    expect(whole).toEqual({ declarations: [scoreDeclaration()], look, blocks: [{ name: 'orivon.fixture', origin: ORIGIN, info: block }] })
    const damaged: ListedSite[] = [
      { ...embedded, site: { ...listed.site, bundleHash: `sha256:${'0'.repeat(64)}` } },
      { ...embedded, read: undefined },
      { ...embedded, read: async () => { throw new Error('unreadable') } },
      { ...embedded, read: async () => new Map() }
    ]
    for (const one of damaged) expect(await readListed([one])).toEqual(whole)
  })

  it('narrow the embedded declarations to the ids a run adds, and give no block for a packet whose address no site can have or whose manifest has none', async () => {
    const listed = await listedFrom(served(), ['score'])
    const embedded = { ...listed, look: NO_LOOK, declarations: [scoreDeclaration(), searchDeclaration()], info: { summary: 'x' } }
    expect((await readListed([embedded])).declarations.map((declaration) => declaration.id)).toEqual(['score'])
    expect((await readListed([{ ...embedded, site: { ...listed.site, ids: ['score', 'search'] } }])).declarations.map((declaration) => declaration.id)).toEqual(['score', 'search'])
    expect((await readListed([{ ...embedded, site: { ...listed.site, address: 'not an address' } }])).blocks).toEqual([])
    const noBlock: ListedSite = { site: listed.site, read: listed.read, look: NO_LOOK, declarations: [scoreDeclaration()] }
    expect((await readListed([noBlock])).blocks).toEqual([])
  })

  it('keep the look the build embedded for a packet whose files differ from the hash the build embedded, are missing or cannot be read, and declare nothing', async () => {
    const listed = await listedFrom(served(), ['score'])
    const embedded = { names: ['Example App', 'Site score'], marks: ['sha256:mark'], words: ['example'] }
    const kept = { names: embedded.names, marks: embedded.marks, words: embedded.words }
    const changed = { ...listed, look: embedded, site: { ...listed.site, bundleHash: `sha256:${'0'.repeat(64)}` } }
    expect(await readListed([changed])).toEqual({ declarations: [], look: kept, blocks: [] })
    expect(await readListed([{ site: listed.site, read: undefined, look: embedded }])).toEqual({ declarations: [], look: kept, blocks: [] })
    expect(await readListed([{ site: listed.site, read: async () => { throw new Error('unreadable') }, look: embedded }])).toEqual({ declarations: [], look: kept, blocks: [] })
    expect(await readListed([{ site: listed.site, read: async () => new Map(), look: embedded }])).toEqual({ declarations: [], look: kept, blocks: [] })
  })

  it('give the look the build embedded and never the one the files say: a packet whose files are fine has its embedded look', async () => {
    const listed = await listedFrom(served(), ['score'])
    const embedded = { names: ['Embedded name'], marks: [], words: [] }
    const read = await readListed([{ ...listed, look: embedded }])
    expect(read.look).toEqual(embedded)
    expect(read.declarations.map((declaration) => declaration.id)).toEqual(['score'])
  })

  it('are nothing for a packet that has no look and whose files differ from the hash the build embedded, or that has no files', async () => {
    const listed = await listedFrom(served(), ['score'])
    const changed = { ...listed, site: { ...listed.site, bundleHash: `sha256:${'0'.repeat(64)}` } }
    expect(await listedDeclarations([changed])).toEqual([])
    expect((await readListed([changed, { site: listed.site, read: undefined }])).look).toEqual({ names: [], marks: [], words: [] })
    expect(await listedDeclarations([{ site: listed.site, read: undefined }])).toEqual([])
    expect(await listedDeclarations([{ site: listed.site, read: async () => { throw new Error('unreadable') } }])).toEqual([])
  })
})
