// Which packets and sites this run adds at a profile's first start, and where each one's files are read from. An ordinary build adds the packages and the sites its
// lists name, reading each from its folder of the packet store. A test build adds the packets its list names, as an ordinary build does, so every profile a spec starts
// from holds what a person's holds; the vendored sites it adds only when a spec asks (`ORIVON_TEST_PREINSTALLED_SITES`: `list` for the sites the build lists too, or the path of a JSON
// file holding `{ packets?: [{ site, directory }], sites?: [{ site, directory }] }`, each `directory` a folder of the files of the packet or the site, a packet's `site.folder`
// being its package name; a `packets` key stands in for the build's own packets, `[]` adding none, and an `alsoPackets` key adds its packets after the build's own). The variable is read only where the compiled-in flag the developer
// grant uses is set: scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Integration } from '../../contracts/index.js'
import { RESERVED_PACKAGE_PREFIX } from '../../integrations/package-name.js'
import type { PairedNames } from '../../integrations/package-name.js'
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import type { ShippedLook } from '../integrations/icon-vetting.js'
import type { ListedPackage } from '../integrations/package-names.js'
import type { PreinstalledAdd } from '../integrations/preinstalled-adds.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import type { PacketListing } from '../shipped-bundle/packet.js'
import { embeddedPackets } from './embedded.js'
import { NO_LOOK, lookOf } from './look.js'
import type { PacketLook } from './look.js'
import { PREINSTALLED_SITES } from './sites.js'
import type { PreinstalledSite } from './sites.js'
import { checkSnapshot, originOf } from './snapshot.js'
import { PACKETS_DIR, readPacketFolder, siteStore } from './store.js'
import type { EmbeddedPacket } from './store.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface ListedSite {
  /** The site as the list records it; for a package, with the bundle hash the build embedded. */
  readonly site: PreinstalledSite
  /** Reads the site's files, which the caller checks against `site.bundleHash`. Absent when the build embedded none for the site, which refuses it where it is tried. */
  readonly read: (() => Promise<ReadonlyMap<string, Uint8Array>>) | undefined
  /** The namespaces the site's name-resolution integrations declare, as the build embedded them. Absent only for a site a test hands in by folder, whose checked files are read for them. */
  readonly namespaces?: readonly string[]
  /** How the site looks to the icon vetting (its names, the digests of its marks), as the build embedded it, so the look holds the site whatever its files are at run time. Absent only for a site a test hands in by folder, whose checked files are read for it. */
  readonly look?: PacketLook
}

export interface Listed {
  /** The packages the build carries, in the order they are added: each is added before the shell's first window, so the profile holds its rows when the person first sees it. */
  readonly packets: readonly ListedSite[]
  /** The sites whose files the build vendors: added in the background once the packets are. */
  readonly sites: readonly ListedSite[]
}

/** The packets of `packets` and the sites of `sites`, each read from its folder of `storeDir` when `carried` has it. */
export function listSites (packets: readonly PacketListing[], sites: readonly PreinstalledSite[], carried: readonly EmbeddedPacket[], storeDir: string): Listed {
  const from = (store: string, site: PreinstalledSite): ListedSite => {
    const found = carried.find((packet) => packet.store === store)
    return found === undefined ? { site, read: undefined, namespaces: [], look: NO_LOOK } : { site: { ...site, bundleHash: found.bundleHash }, read: async () => await readPacketFolder(join(storeDir, store)), namespaces: found.namespaces, look: found.look }
  }
  return {
    packets: packets.map((packet) => from(packet.name, { address: packet.address, folder: packet.name, ids: packet.ids, ...(packet.optional === undefined ? {} : { optional: packet.optional }), ...(packet.starts === undefined ? {} : { starts: packet.starts }), bundleHash: '', publisher: packet.publisher })),
    sites: sites.map((site) => from(siteStore(site.folder), site))
  }
}

/**
 * The packages the list pairs with an origin: `orivon.<name>` with the origin of the packet's site, for each packet, and only these, each with the manifest's own name for the package as the
 * build embedded it. Read from the list alone, never from what a profile holds, so a package whose origin holds nothing is still one of them.
 */
export function listedPackagesOf (packets: readonly ListedSite[]): readonly ListedPackage[] {
  return packets.flatMap(({ site, look }): ListedPackage[] => {
    try {
      const title = look?.names[0]
      return [{ name: `${RESERVED_PACKAGE_PREFIX}${site.folder}`, origin: originOf(site), ...(title === undefined ? {} : { title }) }]
    } catch {
      // An address no site can have is refused where the packet is tried; it pairs nothing.
      return []
    }
  })
}

/** The packages of `listedPackagesOf` whose packet this profile added at some time, as `added` says (the pre-install's record, which a removal does not unsay): a packet that was refused or never tried is none. */
export function addedPackagesOf (packets: readonly ListedSite[], added: (origin: string) => boolean): readonly ListedPackage[] {
  return listedPackagesOf(packets).filter(({ origin }) => added(origin))
}

/** The package names the list pairs with an origin, as a question: `listedPackagesOf`, and no other site is read as holding a packet's name. */
export function pairedNamesOf (packets: readonly ListedSite[]): PairedNames {
  const pairs = new Map(listedPackagesOf(packets).map(({ name, origin }) => [name, origin]))
  return (name, origin) => pairs.get(name) === origin
}

/** Where each of `packets` has its integrations added from, and which ids: what a choice held under an older name is read against, before any row is added. */
export function addsOf (packets: readonly ListedSite[]): readonly PreinstalledAdd[] {
  return packets.flatMap(({ site }) => {
    try {
      return [{ origin: originOf(site), ids: site.ids }]
    } catch {
      // An address no site can have is refused where the packet is tried; it adds nothing.
      return []
    }
  })
}

/** What the packets the build lists say of themselves: their declarations, read from their files, and their look, as the build embedded it. */
export interface ListedReading {
  /** The declarations of the integrations the listings name by id. */
  readonly declarations: readonly Integration[]
  /** The names, marks and own-mark words of every integration and package the manifests declare, the ones a listing leaves for the person to add as well. */
  readonly look: ShippedLook
}

/**
 * What one packet says of itself. Its declarations are read from its files once they are checked against the hash the build embedded, and are none when the files differ, are missing or
 * cannot be read. Its look is the one the build embedded, so a packet whose files are damaged keeps its place in the look; a packet handed in with no look (a test's folder) is read from its
 * checked files and has none when they fail.
 */
async function readPacket ({ site, read, look }: ListedSite): Promise<ListedReading> {
  const without: ListedReading = { declarations: [], look: look ?? NO_LOOK }
  if (read === undefined) return without
  try {
    const files = await checkSnapshot(site, await read())
    const origin = originOf(site)
    const found = await listedFiles(origin, files)
    if (!found.ok) return without
    const { manifest, listed } = found
    return { declarations: (manifest.integrations ?? []).filter((declaration) => site.ids.includes(declaration.id)), look: look ?? lookOf(origin, manifest, listed) }
  } catch {
    return without
  }
}

/**
 * What the packets declare of the integrations their listings name by id, and how they look (every name and mark they ship). The declarations are read from their files after the files
 * are checked against the hash the build embedded: a packet whose files are missing or differ declares nothing here, and the run refuses it where it is tried. The look is the build's, whatever
 * the files are. Never rejects.
 */
export async function readListed (packets: readonly ListedSite[]): Promise<ListedReading> {
  const each = await Promise.all(packets.map(readPacket))
  return { declarations: each.flatMap((one) => one.declarations), look: { names: each.flatMap((one) => one.look.names), marks: each.flatMap((one) => one.look.marks), words: each.flatMap((one) => one.look.words ?? []) } }
}

/** The declarations of the integrations the packets' listings name by id, read from the checked files. */
export async function listedDeclarations (packets: readonly ListedSite[]): Promise<readonly Integration[]> {
  return (await readListed(packets)).declarations
}

function compiled (): Listed {
  return listSites(PREINSTALLED_PACKETS, PREINSTALLED_SITES, embeddedPackets(), join(import.meta.dirname, PACKETS_DIR))
}

export function listedSites (env: NodeJS.ProcessEnv = process.env): Listed {
  if (!SEAM_ENABLED) return compiled()
  const asked = env['ORIVON_TEST_PREINSTALLED_SITES']?.trim()
  if (asked === undefined || asked === '') return { packets: compiled().packets, sites: [] }
  if (asked === 'list') return compiled()
  type Folders = ReadonlyArray<{ readonly site: PreinstalledSite, readonly directory: string }>
  const { packets, alsoPackets, sites } = JSON.parse(readFileSync(asked, 'utf8')) as { readonly packets?: Folders, readonly alsoPackets?: Folders, readonly sites?: Folders }
  const read = (listed: Folders | undefined): readonly ListedSite[] => (listed ?? []).map(({ site, directory }) => ({ site, read: async () => await readPacketFolder(directory) }))
  return { packets: packets === undefined ? [...compiled().packets, ...read(alsoPackets)] : read(packets), sites: read(sites) }
}
