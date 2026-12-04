// test:changed reads resources/preinstalled-sites/ scripts/build/tests/fixtures/ src/packages/
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PREINSTALLED_PACKETS } from '../../../src/main/preinstalled/packets.js'
import { PREINSTALLED_SITES } from '../../../src/main/preinstalled/sites.js'
import { originOf } from '../../../src/main/preinstalled/snapshot.js'
import { siteStore } from '../../../src/main/preinstalled/store.js'
import type { PacketContent, PacketListing } from '../../../src/main/shipped-bundle/packet.js'
import { PREINSTALLED_SITES_DIR, assemblePacket, builtPackets, carriedPackets, checkWritten, folderFiles, preinstalledFiles, preinstalledRecords } from '../bundles/preinstalled-sites-bundle.js'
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
    expect(carried).toEqual(made.map((each) => ({ store: each.store, bundleHash: each.site.bundleHash })))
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

  it('is embedded by its name and bundle hash alone, with its files and a record written beside the build', async () => {
    const built = await builtPackets(root, { packets: [listing], sites: [], packagesDir: PACKAGES })
    const carried = JSON.stringify(carriedPackets(built))
    expect(JSON.parse(carried)).toEqual([{ store: 'fixture', bundleHash: built[0]?.site.bundleHash }])
    expect(carried).not.toContain('fixture-packet-host')
    const written = preinstalledFiles(built).map((file) => file.fileName).sort()
    expect(written).toEqual([...FIXTURE_FILES.map((path) => `packets/fixture${path}`), 'shipped-integrations/preinstalled-fixture-node.json'].sort())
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
    await expect(assemblePacket(listing, { ...packet, pages: { ...packet.pages, '/host.js': 'x' } }, { '/host.js': 'x' })).rejects.toThrow(/a page and a script have the same path/)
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
