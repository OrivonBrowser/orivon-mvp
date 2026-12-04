// test:changed reads resources/preinstalled-sites/
// The sites a run lists and where each is read from: the packet store folder of each, with the hash the build embedded, and nothing for a site the build embedded no folder for.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { listSites, listedSites } from '../listed.js'
import { PREINSTALLED_PACKETS } from '../packets.js'
import { PREINSTALLED_SITES } from '../sites.js'
import { checkSnapshot } from '../snapshot.js'
import { siteStore } from '../store.js'
import { PUBLISHER } from './site-fixture.js'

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
    const [listed] = listSites([], [vendored], [{ store, bundleHash: vendored.bundleHash }], dir)
    expect(listed?.site).toEqual(vendored)
    const files = await listed?.read?.()
    expect([...(await checkSnapshot(listed!.site, files!)).keys()]).toContain('/.well-known/orivon.json')
    writeFileSync(join(dir, store, 'index.html'), '<!doctype html><title>changed</title>')
    await expect(checkSnapshot(listed!.site, (await listed?.read?.())!)).rejects.toThrow(/hash to sha256:[0-9a-f]+, not the/)
  })

  it('check a package against the hash the build embedded for it, not the one a list holds', async () => {
    const packet: PacketListing = { name: 'fixture', address: 'fixture.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    const embedded = `sha256:${'c'.repeat(64)}`
    const [listed] = listSites([packet], [], [{ store: 'fixture', bundleHash: embedded }], storeDir())
    expect(listed?.site).toEqual({ address: 'fixture.orivon.eth', folder: 'fixture', ids: ['trade'], bundleHash: embedded, publisher: PUBLISHER })
    await expect(listed?.read?.()).rejects.toThrow(/ENOENT/)
  })

  it('have no way to read a site the build embedded no folder for', () => {
    const packet: PacketListing = { name: 'fixture', address: 'fixture.orivon.eth', ids: ['trade'], publisher: PUBLISHER }
    expect(listSites([packet], [vendored], [], storeDir()).map((listed) => listed.read)).toEqual([undefined, undefined])
  })

  it('are the vendored sites and the listed packages of this build, with none readable when the build embedded none', () => {
    expect(listedSites({}).map((listed) => listed.site.folder)).toEqual([...PREINSTALLED_PACKETS.map((packet) => packet.name), ...PREINSTALLED_SITES.map((site) => site.folder)])
    expect(listedSites({}).every((listed) => listed.read === undefined)).toBe(true)
  })

  it('keep a folder of the packet store apart for each package and each vendored site', () => {
    expect(new Set([...PREINSTALLED_PACKETS.map((packet) => packet.name), ...PREINSTALLED_SITES.map((site) => siteStore(site.folder))]).size).toBe(PREINSTALLED_PACKETS.length + PREINSTALLED_SITES.length)
  })
})
