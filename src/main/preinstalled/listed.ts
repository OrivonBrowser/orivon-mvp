// Which packets and sites this run adds at a profile's first start, and where each one's files are read from. An ordinary build adds the packages and the sites its
// lists name, reading each from its folder of the packet store. A test build adds the packets its list names, as an ordinary build does, so every profile a spec starts
// from holds what a person's holds; the vendored sites it adds only when a spec asks (`ORIVON_TEST_PREINSTALLED_SITES`: `list` for the sites the build lists too, or the path of a JSON
// file holding `{ packets?: [{ site, directory }], sites?: [{ site, directory }] }`, each `directory` a folder of the files of the packet or the site, a packet's `site.folder`
// being its package name; a `packets` key stands in for the build's own packets, `[]` adding none). The variable is read only where the compiled-in flag the developer
// grant uses is set: scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Integration } from '../../contracts/index.js'
import { RESERVED_PACKAGE_PREFIX } from '../../integrations/package-name.js'
import type { PairedNames } from '../../integrations/package-name.js'
import { entryCanonicalPath } from '../../loader/fetch/asset.js'
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { digestOf, ownMarkWords } from '../integrations/icon-vetting.js'
import type { ShippedLook } from '../integrations/icon-vetting.js'
import type { PreinstalledAdd } from '../integrations/preinstalled-adds.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import type { PacketListing } from '../shipped-bundle/packet.js'
import { embeddedPackets } from './embedded.js'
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
    return found === undefined ? { site, read: undefined, namespaces: [] } : { site: { ...site, bundleHash: found.bundleHash }, read: async () => await readPacketFolder(join(storeDir, store)), namespaces: found.namespaces }
  }
  return {
    packets: packets.map((packet) => from(packet.name, { address: packet.address, folder: packet.name, ids: packet.ids, ...(packet.starts === undefined ? {} : { starts: packet.starts }), bundleHash: '', publisher: packet.publisher })),
    sites: sites.map((site) => from(siteStore(site.folder), site))
  }
}

/**
 * The package names the list pairs with an origin: `orivon.<name>` with the origin of the packet's site, for each packet, and only these. The packet's manifest `id` is
 * that name, and no other site is read as holding it.
 */
export function pairedNamesOf (packets: readonly ListedSite[]): PairedNames {
  const pairs = new Map<string, string>()
  for (const { site } of packets) {
    try {
      pairs.set(`${RESERVED_PACKAGE_PREFIX}${site.folder}`, originOf(site))
    } catch {
      // An address no site can have is refused where the packet is tried; it pairs nothing.
    }
  }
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

/** What the packets the build lists say of themselves, read from their files. */
export interface ListedReading {
  /** The declarations of the integrations the listings name by id. */
  readonly declarations: readonly Integration[]
  /** The names, marks and own-mark words of every integration and package the files declare, the ones a listing leaves for the person to add as well. */
  readonly look: ShippedLook
}

const NOTHING: ListedReading = { declarations: [], look: { names: [], marks: [], words: [] } }

/** What one packet says of itself, or nothing when its files differ from the hash the build embedded, are missing or cannot be read. */
async function readPacket ({ site, read }: ListedSite): Promise<ListedReading> {
  if (read === undefined) return NOTHING
  try {
    const files = await checkSnapshot(site, await read())
    const origin = originOf(site)
    const found = await listedFiles(origin, files)
    if (!found.ok) return NOTHING
    const { manifest, listed } = found
    const integrations = manifest.integrations ?? []
    const paths = [...integrations.map((declaration) => declaration.icon), manifest.package?.picture]
    const marks = paths.flatMap((path) => {
      const canonical = path === undefined ? null : entryCanonicalPath(origin, path)
      const bytes = canonical === null ? undefined : listed.get(canonical)
      return bytes === undefined ? [] : [digestOf(bytes)]
    })
    return { declarations: integrations.filter((declaration) => site.ids.includes(declaration.id)), look: { names: [manifest.name, ...integrations.map((declaration) => declaration.name)], marks, words: ownMarkWords(manifest.name, paths) } }
  } catch {
    return NOTHING
  }
}

/**
 * What the packets declare of the integrations their listings name by id, and how they look (every name and mark they ship), read from their files after the files are checked
 * against the hash the build embedded. A packet whose files are missing or differ says nothing here: the run refuses it where it is tried. Never rejects.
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
  const { packets, sites } = JSON.parse(readFileSync(asked, 'utf8')) as { readonly packets?: Folders, readonly sites?: Folders }
  const read = (listed: Folders | undefined): readonly ListedSite[] => (listed ?? []).map(({ site, directory }) => ({ site, read: async () => await readPacketFolder(directory) }))
  return { packets: packets === undefined ? compiled().packets : read(packets), sites: read(sites) }
}
