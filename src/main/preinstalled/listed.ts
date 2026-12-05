// Which packets and sites this run adds at a profile's first start, and where each one's files are read from. An ordinary build adds the packages and the sites its
// lists name, reading each from its folder of the packet store. A test build adds the packets its list names, as an ordinary build does, so every profile a spec starts
// from holds what a person's holds; the vendored sites it adds only when a spec asks (`ORIVON_TEST_PREINSTALLED_SITES`: `list` for the sites the build lists too, or the path of a JSON
// file holding `{ packets?: [{ site, directory }], sites?: [{ site, directory }], swap?: [{ site, directory }] }`, each `directory` a folder of the files of the packet or the site, a packet's `site.folder`
// being its package name; a `packets` key stands in for the build's own packets, `[]` adding none, and each entry of `swap` stands in for the build's packet of the same folder while the rest stay, so a spec
// can put a fixture in place of one package and keep the others). The variable is read only where the compiled-in flag the developer
// grant uses is set: scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Integration } from '../../contracts/index.js'
import { RESERVED_PACKAGE_PREFIX } from '../../integrations/package-name.js'
import type { PairedNames } from '../../integrations/package-name.js'
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import type { PreinstalledAdd } from '../integrations/preinstalled-adds.js'
import type { CarriedRow } from '../integrations/registry-assembly.js'
import { loadRowEntryId } from '../../integrations/load-rows.js'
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
    return found === undefined ? { site, read: undefined } : { site: { ...site, bundleHash: found.bundleHash }, read: async () => await readPacketFolder(join(storeDir, store)) }
  }
  return {
    packets: packets.map((packet) => from(packet.name, { address: packet.address, folder: packet.name, ids: packet.ids, bundleHash: '', publisher: packet.publisher })),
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

/**
 * What the packets declare of the integrations their listings name by id, read from their files after the files are checked against the hash the build embedded. A packet
 * whose files are missing or differ declares nothing here: the run refuses it where it is tried.
 */
export async function listedDeclarations (packets: readonly ListedSite[]): Promise<readonly Integration[]> {
  const declared = await Promise.all(packets.map(async ({ site, read }): Promise<readonly Integration[]> => {
    if (read === undefined) return []
    try {
      const files = await checkSnapshot(site, await read())
      const found = await listedFiles(originOf(site), files)
      return found.ok ? (found.manifest.integrations ?? []).filter((declaration) => site.ids.includes(declaration.id)) : []
    } catch {
      return []
    }
  }))
  return declared.flat()
}

/**
 * The earlier built-in rows the build's packets took over, each with the id the registry gives the row that did: `origin#declaration@record.row`, the origin the packet is
 * added from. What a profile kept for an earlier row is read against this once its packet's rows are in the registry (`IntegrationsService.carryModes`).
 */
export function rowCarriesOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly CarriedRow[] {
  return packets.flatMap((packet) => {
    try {
      const origin = originOf(packet)
      return (packet.carries ?? []).map((carry) => ({ from: carry.from, to: loadRowEntryId(origin, carry.declaration, carry.record, carry.row), ...(carry.setting === undefined ? {} : { setting: carry.setting }) }))
    } catch {
      // An address no site can have is refused where the packet is tried; it carries nothing.
      return []
    }
  })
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
  const { packets, sites, swap } = JSON.parse(readFileSync(asked, 'utf8')) as { readonly packets?: Folders, readonly sites?: Folders, readonly swap?: Folders }
  const read = (listed: Folders | undefined): readonly ListedSite[] => (listed ?? []).map(({ site, directory }) => ({ site, read: async () => await readPacketFolder(directory) }))
  return { packets: packets === undefined ? swapped(compiled().packets, read(swap)) : read(packets), sites: read(sites) }
}

/** `packets` with each of `swap` in the place of the packet of its own folder; a swap whose folder no packet has is left out, so a fixture never adds a package. */
function swapped (packets: readonly ListedSite[], swap: readonly ListedSite[]): readonly ListedSite[] {
  return packets.map((packet) => swap.find((each) => each.site.folder === packet.site.folder) ?? packet)
}
