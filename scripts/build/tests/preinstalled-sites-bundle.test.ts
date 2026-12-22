// test:changed reads resources/preinstalled-sites/ scripts/build/tests/fixtures/ src/packages/
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PREINSTALLED_PACKETS } from '../../../src/packages/preinstalled.js'
import { PREINSTALLED_SITES } from '../../../src/main/preinstalled/sites.js'
import { digestOf } from '../../../src/main/integrations/icon-vetting.js'
import type { PreinstalledSite } from '../../../src/main/preinstalled/sites.js'
import { originOf } from '../../../src/main/integrations/install-entry-points.js'
import { siteStore } from '../../../src/main/preinstalled/store.js'
import type { PacketContent, PacketListing } from '../../../src/main/shipped-bundle/packet.js'
import { PREINSTALLED_SITES_DIR, assemblePacket, builtPackets, carriedPackets, checkWritten, folderFiles, preinstalledFiles, preinstalledRecords } from '../bundles/preinstalled-sites-bundle.js'
import { EXTENSIONS_DECLARATIONS } from '../../../src/packages/extensions/integration/declaration.js'
import { EXTENSIONS_PACKET } from '../../../src/packages/extensions/main/index.js'
import { packet } from './fixtures/packages/fixture/packet.js'

const root = process.cwd()
/** What this build lists, made once for the file: each packet bundles its scripts, which takes a while. */
let everything: ReturnType<typeof builtPackets> | undefined
const built = async (): ReturnType<typeof builtPackets> => await (everything ??= builtPackets(root))
const BUILD_MS = 180_000
const PACKAGES = 'scripts/build/tests/fixtures/packages'
const listing: PacketListing = { name: 'fixture', address: 'fixture.orivon.eth', ids: ['node'], publisher: { kind: 'fixed' } }
const FIXTURE_FILES = ['/.well-known/orivon.json', '/host.js', '/icon.svg', '/node.html']

const filesUnder = (folder: string): string[] => readdirSync(folder).flatMap((name) => {
  const path = join(folder, name)
  return statSync(path).isDirectory() ? filesUnder(path).map((file) => `${name}/${file}`) : [name]
})

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

/** `files` written to a fresh output folder as the build writes them, and the folder. */
function output (files: ReadonlyArray<{ readonly fileName: string, readonly source: string | Uint8Array }>): string {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-packets-out-'))
  folders.push(folder)
  for (const { fileName, source } of files) {
    mkdirSync(dirname(join(folder, fileName)), { recursive: true })
    writeFileSync(join(folder, fileName), source)
  }
  return folder
}

describe('a vendored site whose manifest the build cannot read', () => {
  it('fails the build, and never embeds an empty look or no namespaces for it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-vendored-'))
    folders.push(folder)
    mkdirSync(join(folder, PREINSTALLED_SITES_DIR, 'unreadable', '.well-known'), { recursive: true })
    writeFileSync(join(folder, PREINSTALLED_SITES_DIR, 'unreadable', '.well-known', 'orivon.json'), '{ not a manifest')
    const site: PreinstalledSite = { address: 'unreadable.orivon.eth', folder: 'unreadable', ids: ['node'], bundleHash: `sha256:${'0'.repeat(64)}`, publisher: { kind: 'fixed' } }
    await expect(builtPackets(folder, { packets: [], sites: [site] })).rejects.toThrow(/unreadable: the manifest does not read/)
  })
})

describe('the vendored sites this build lists', () => {
  it('each have a folder whose files hash to the list, declare every listed id, and are carried whole into a folder of the packet store', async () => {
    const made = await built()
    expect(made.map((each) => each.store)).toEqual([...PREINSTALLED_PACKETS.map((each) => each.name), ...PREINSTALLED_SITES.map((site) => siteStore(site.folder))])
    for (const site of PREINSTALLED_SITES) {
      const carried = [...made.find((each) => each.store === siteStore(site.folder))!.files.keys()].sort()
      const held = filesUnder(join(root, PREINSTALLED_SITES_DIR, site.folder)).map((path) => `/${path}`).sort()
      expect(carried, `${site.folder}: every file of the folder is a file the site published`).toEqual(held)
      expect([...folderFiles(root, site).keys()].sort()).toEqual(held)
    }
  }, BUILD_MS)

  it('are named by an address a site is added from, and each listed id has a record beside the build', async () => {
    for (const site of PREINSTALLED_SITES) expect(originOf(site)).toMatch(/^https:\/\//)
    const listed = [...PREINSTALLED_PACKETS.map((each) => ({ name: each.name, ids: each.ids })), ...PREINSTALLED_SITES.map((site) => ({ name: site.folder, ids: site.ids }))]
    const written = preinstalledRecords(await built()).map((record) => record.fileName)
    expect(written).toEqual(listed.flatMap(({ name, ids }) => ids.map((id) => `shipped-integrations/preinstalled-${name}-${id}.json`)))
  }, BUILD_MS)

  it('list a folder once and an id once', () => {
    expect(new Set(PREINSTALLED_SITES.map((site) => site.folder)).size).toBe(PREINSTALLED_SITES.length)
    for (const site of PREINSTALLED_SITES) expect(new Set(site.ids).size).toBe(site.ids.length)
  })

  it('carry nothing but their names and bundle hashes in the main build, and write their files to the packet store beside it', async () => {
    const made = await built()
    const carried = carriedPackets(made)
    expect(carried).toEqual(made.map((each) => ({ store: each.store, bundleHash: each.site.bundleHash, namespaces: each.namespaces, look: each.look, ...each.facts })))
    const files = preinstalledFiles(made).filter((file) => file.fileName.startsWith('packets/'))
    expect(files.length).toBeGreaterThan(0)
    for (const site of PREINSTALLED_SITES) expect(files.map((file) => file.fileName)).toContain(`packets/${siteStore(site.folder)}/.well-known/orivon.json`)
  }, BUILD_MS)
})

describe('a package folder the build turns into a packet', () => {
  it('assembles into the files its packet states, hashed as a bundle, with its script bundled from its source', async () => {
    const [built, ...rest] = await builtPackets(root, { packets: [listing], sites: [], packagesDir: PACKAGES })
    expect(rest).toEqual([])
    expect(built?.store).toBe('fixture')
    expect([...built!.files.keys()].sort()).toEqual(FIXTURE_FILES)
    expect(built?.site).toEqual({ address: 'fixture.orivon.eth', folder: 'fixture', ids: ['node'], bundleHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) as string, publisher: { kind: 'fixed' } })
    const script = new TextDecoder().decode(built!.files.get('/host.js'))
    expect(script).toContain('fixture-packet-host')
    expect(JSON.parse(new TextDecoder().decode(built!.files.get('/.well-known/orivon.json'))).id).toBe('orivon.fixture')
  })

  it('is embedded by its name, bundle hash, namespaces, look, declarations and `package` block alone, with its files and a record written beside the build', async () => {
    const built = await builtPackets(root, { packets: [listing], sites: [], packagesDir: PACKAGES })
    const carried = JSON.stringify(carriedPackets(built))
    expect(JSON.parse(carried)).toEqual([{ store: 'fixture', bundleHash: built[0]?.site.bundleHash, namespaces: [], look: { names: ['Fixture package', 'Fixture node'], marks: [], words: [] }, declarations: [{ type: 'network-node', id: 'node', name: 'Fixture node', hosting: 'page', entry: 'node.html', codes: ['BTC_NET_0_1'] }], info: { summary: 'Reads the fixture node.' } }])
    expect(carried).not.toContain('fixture-packet-host')
    const written = preinstalledFiles(built).map((file) => file.fileName).sort()
    expect(written).toEqual([...FIXTURE_FILES.map((path) => `packets/fixture${path}`), 'shipped-integrations/preinstalled-fixture-node.json'].sort())
  })

  it('carries the look its checked manifest gives: every name it declares, the digest of each icon it ships, and the service its own icon file is named for', async () => {
    const withIcons: PacketContent = {
      ...packet,
      manifest: (paths) => {
        const read = JSON.parse(packet.manifest(paths)) as { integrations: Array<Record<string, unknown>> }
        return JSON.stringify({ ...read, name: 'Icon', integrations: read.integrations.map((integration) => ({ ...integration, icon: 'icon.svg' })) })
      }
    }
    const made = await assemblePacket(listing, withIcons, { '/host.js': 'console.log(1)' })
    const icon = made.files.get('/icon.svg')
    expect(icon).toBeDefined()
    expect(made.look).toEqual({ names: ['Icon', 'Fixture node'], marks: [digestOf(icon!)], words: ['icon'] })
    expect(carriedPackets([made])[0]?.look).toEqual(made.look)
  })

  it('carries the declarations of the ids its listing names and no other, and the `package` block of its checked manifest, so a start reads no file of the packet for them', async () => {
    const withTwo: PacketContent = {
      ...packet,
      manifest: (paths) => {
        const read = JSON.parse(packet.manifest(paths)) as { integrations: Array<Record<string, unknown>> }
        return JSON.stringify({ ...read, integrations: [...read.integrations, { type: 'network-node', id: 'other', name: 'Other node', hosting: 'page', entry: 'node.html', codes: ['BTC_NET_0_1'] }] })
      }
    }
    const made = await assemblePacket(listing, withTwo, { '/host.js': 'console.log(1)' })
    expect(made.facts.declarations.map((declaration) => declaration.id)).toEqual(['node'])
    expect(made.look.names).toEqual(['Fixture package', 'Fixture node', 'Other node'])
    expect(made.facts.info).toEqual({ summary: 'Reads the fixture node.' })
    expect(carriedPackets([made])[0]).toMatchObject({ declarations: made.facts.declarations, info: made.facts.info })
    const bare: PacketContent = {
      ...packet,
      manifest: (paths) => {
        const read = JSON.parse(packet.manifest(paths)) as Record<string, unknown>
        delete read['package']
        return JSON.stringify(read)
      }
    }
    const without = await assemblePacket(listing, bare, { '/host.js': 'console.log(1)' })
    expect(without.facts.info).toBeUndefined()
    expect('info' in carriedPackets([without])[0]!).toBe(false)
  })

  it('hashes the same files to the same bundle hash, and other files to another', async () => {
    const scripts = { '/host.js': 'console.log(1)' }
    const first = await assemblePacket(listing, packet, scripts)
    expect((await assemblePacket(listing, packet, scripts)).site.bundleHash).toBe(first.site.bundleHash)
    expect((await assemblePacket(listing, packet, { '/host.js': 'console.log(2)' })).site.bundleHash).not.toBe(first.site.bundleHash)
  })

  it('fails the build when an id the list names is not declared, none is named, or the manifest is not the package\'s', async () => {
    const scripts = { '/host.js': 'console.log(1)' }
    await expect(assemblePacket({ ...listing, ids: ['node', 'missing'] }, packet, scripts)).rejects.toThrow(/declares no integration missing/)
    await expect(assemblePacket({ ...listing, ids: [] }, packet, scripts)).rejects.toThrow(/no integration is listed/)
    await expect(assemblePacket({ ...listing, name: 'other' }, packet, scripts)).rejects.toThrow(/the manifest's id is orivon\.fixture, not orivon\.other/)
  })

  it('fails the build when the manifest lists a file the package does not provide, or leaves one out', async () => {
    const scripts = { '/host.js': 'console.log(1)' }
    const lists = (extra: string[], without: string[] = []): PacketContent => ({ ...packet, manifest: (paths) => packet.manifest([...paths.filter((path) => !without.includes(path)), ...extra]) })
    await expect(assemblePacket(listing, lists(['missing.html']), scripts)).rejects.toThrow(/lists missing\.html, which the files do not hold/)
    await expect(assemblePacket(listing, lists([], ['icon.svg']), scripts)).rejects.toThrow(/the manifest lists none of \/icon\.svg/)
  })

  it('fails the build for a path the package may not provide, and for a page and a script at the same path', async () => {
    await expect(assemblePacket(listing, { ...packet, pages: { ...packet.pages, 'no-slash.html': 'x' } }, { '/host.js': 'x' })).rejects.toThrow(/no-slash\.html is not a path the package may provide/)
    await expect(assemblePacket(listing, { ...packet, pages: { ...packet.pages, '/.well-known/orivon.json': '{}' } }, { '/host.js': 'x' })).rejects.toThrow(/not a path the package may provide/)
    await expect(assemblePacket(listing, { ...packet, pages: { ...packet.pages, '/host.js': 'x' } }, { '/host.js': 'x' })).rejects.toThrow(/have the same path/)
  })

  it('fails the build for a package with no packet, and for a package listed twice', async () => {
    await expect(builtPackets(root, { packets: [{ ...listing, name: 'absent' }], sites: [], packagesDir: PACKAGES })).rejects.toThrow()
    await expect(builtPackets(root, { packets: [listing, listing], sites: [], packagesDir: PACKAGES })).rejects.toThrow(/fixture is the folder of two sites/)
  })
})

describe('the output the build wrote', () => {
  it('is the files that were hashed', async () => {
    const built = await builtPackets(root, { packets: [listing], sites: [], packagesDir: PACKAGES })
    await expect(checkWritten(output(preinstalledFiles(built)), built)).resolves.toBeUndefined()
  })

  it('fails the build when a file of a packet changed after its hash was taken', async () => {
    const built = await builtPackets(root, { packets: [listing], sites: [], packagesDir: PACKAGES })
    const folder = output(preinstalledFiles(built))
    writeFileSync(join(folder, 'packets/fixture/host.js'), 'console.log("changed")')
    await expect(checkWritten(folder, built)).rejects.toThrow(/hash to sha256:[0-9a-f]+, not the/)
  })

  it('fails the build when a file of a packet is missing, or the packet has no folder', async () => {
    const built = await builtPackets(root, { packets: [listing], sites: [], packagesDir: PACKAGES })
    const missing = output(preinstalledFiles(built).filter((file) => !file.fileName.endsWith('/host.js')))
    await expect(checkWritten(missing, built)).rejects.toThrow(/lists host\.js, which the files do not hold/)
    await expect(checkWritten(output([]), built)).rejects.toThrow(/fixture: the build wrote no files/)
  })
})

describe('a file a package carries that the repository does not hold', () => {
  const filed: PacketListing = { name: 'filed', address: 'filed.orivon.eth', ids: ['blocker'], publisher: { kind: 'fixed' } }

  it('is read as it is, by the path the packet names, and served at the path the packet gives it', async () => {
    const [built] = await builtPackets(root, { packets: [filed], sites: [], packagesDir: PACKAGES })
    expect(built?.files.get('/data.bin')).toEqual(new Uint8Array(readFileSync(join(root, PACKAGES, 'filed', 'data.bin'))))
    expect(JSON.parse(new TextDecoder().decode(built!.files.get('/.well-known/orivon.json'))).assets).toEqual(['data.bin'])
  })

  it('is hashed into the bundle: the same bytes give the same bundle hash, other bytes another', async () => {
    const bytes = (value: number): Record<string, Uint8Array> => ({ '/data.bin': new Uint8Array([value]) })
    const first = await assemblePacket(filed, (await import('./fixtures/packages/filed/packet.js')).packet, {}, bytes(1))
    expect((await assemblePacket(filed, (await import('./fixtures/packages/filed/packet.js')).packet, {}, bytes(1))).site.bundleHash).toBe(first.site.bundleHash)
    expect((await assemblePacket(filed, (await import('./fixtures/packages/filed/packet.js')).packet, {}, bytes(2))).site.bundleHash).not.toBe(first.site.bundleHash)
  })

  it('fails the build when it is not there, and names the fetch that makes it', async () => {
    await expect(builtPackets(root, { packets: [{ ...filed, name: 'unfilled' }], sites: [], packagesDir: PACKAGES })).rejects.toThrow(/unfilled: scripts\/build\/tests\/fixtures\/packages\/unfilled\/absent\.bin cannot be read.*fetch-bundled-extensions\.mjs/)
  })
})

describe('the extensions packet this build lists', () => {
  it('is built with the `.crx` its declaration pins as a file of its site, and declares exactly the declarations the package carries', async () => {
    const [built, ...rest] = await builtPackets(root, { packets: [EXTENSIONS_PACKET], sites: [] })
    expect(rest).toEqual([])
    const [declaration] = EXTENSIONS_DECLARATIONS
    const crx = built?.files.get(`/${declaration?.crx ?? ''}`)
    expect(crx).toBeDefined()
    expect(createHash('sha256').update(crx!).digest('hex')).toBe(declaration?.hash)
    const manifest = JSON.parse(new TextDecoder().decode(built!.files.get('/.well-known/orivon.json'))) as { id: string, integrations: unknown, package: { summary: string, picture: string } }
    expect(manifest.id).toBe('orivon.extensions')
    expect(manifest.integrations).toEqual(EXTENSIONS_DECLARATIONS)
    expect([...built!.files.keys()].sort()).toEqual(['/.well-known/orivon.json', '/icon.png', '/index.html', `/${declaration?.crx ?? ''}`].sort())
    expect(built?.site.ids).toEqual(EXTENSIONS_PACKET.ids)
  })
})
