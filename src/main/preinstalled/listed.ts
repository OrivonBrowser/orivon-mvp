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
import { noteProblem } from '../diagnostics/problem-hook.js'
import { listenClaimsOf } from '../integrations/listen-claims.js'
import type { ShippedListens } from '../integrations/listen-claims.js'
import type { PreinstalledAdd } from '../integrations/preinstalled-adds.js'
import type { CarriedRow } from '../integrations/registry-assembly.js'
import { loadRowEntryId } from '../../integrations/load-rows.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import type { PacketListing } from '../shipped-bundle/packet.js'
import { embeddedPackets } from './embedded.js'
import { PREINSTALLED_SITES } from './sites.js'
import type { PreinstalledSite } from './sites.js'
import { originOf } from '../integrations/install-entry-points.js'
import { checkSnapshot } from './snapshot.js'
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

/** Where a packet whose files could not be read is said, with its folder and why: the log, unless a caller says otherwise. */
export type Say = (line: string) => void
const toLog: Say = (line) => { console.warn(line) }
const UNREAD_SUMMARY = 'A package this browser carries could not be read, so an integration from outside it that asks to listen on a range of ports that does not lie inside a single range its origin holds already is not added or updated until it can be, while one whose every range lies inside a range its origin holds is let through. Reinstalling Orivon repairs its files.'

/** Says that the package of `folder` could not be read for the ports it declares to listen on, in the log and as a note a report can be about. */
function unreadPacket (folder: string, why: string, say: Say): void {
  say(`[preinstalled] the package ${folder} was not read for the ports it declares to listen on: ${why}`)
  noteProblem({ area: 'integration', code: 'packet-unread', summary: UNREAD_SUMMARY, detail: `${folder}: ${why}` })
}

/**
 * What each of `packets` declares of the integrations its listing names by id, read from its files after the files are checked against the hash the build embedded, with the origin the packet is added from, how many
 * of the packets that have files could not be read or did not check at this moment, and the origins of those packets: a packet that cannot be read is still one the build ships.
 */
async function declaredByPackets (packets: readonly ListedSite[], say: Say): Promise<{ readonly declared: ReadonlyArray<{ readonly origin: string, readonly declarations: readonly Integration[] }>, readonly unread: number, readonly unreadOrigins: readonly string[] }> {
  const read = await Promise.all(packets.map(async ({ site, read }) => {
    if (read === undefined) return undefined
    let origin: string | undefined
    try {
      origin = originOf(site)
      const files = await checkSnapshot(site, await read())
      const found = await listedFiles(origin, files)
      if (found.ok) return { origin, declarations: (found.manifest.integrations ?? []).filter((declaration) => site.ids.includes(declaration.id)) }
      unreadPacket(site.folder, found.reason, say)
      return { unread: origin }
    } catch (error) {
      unreadPacket(site.folder, String(error), say)
      return { unread: origin }
    }
  }))
  const declared: Array<{ readonly origin: string, readonly declarations: readonly Integration[] }> = []
  const unreadOrigins: string[] = []
  let unread = 0
  for (const each of read) {
    if (each === undefined) continue
    if ('unread' in each) {
      unread++
      if (each.unread !== undefined) unreadOrigins.push(each.unread)
    } else declared.push(each)
  }
  return { declared, unread, unreadOrigins }
}

/**
 * What the packets declare of the integrations their listings name by id, read from their files after the files are checked against the hash the build embedded. A packet
 * whose files are missing or differ declares nothing here: the run refuses it where it is tried.
 */
export async function listedDeclarations (packets: readonly ListedSite[], say: Say = toLog): Promise<readonly Integration[]> {
  return (await declaredByPackets(packets, say)).declared.flatMap(({ declarations }) => declarations)
}

/**
 * The ranges the packets declare to listen on, and the origins they are added from, decided from the same declarations; `unread` says how many packets with files could not be read now, and is absent when none.
 * The origin of a packet that could not be read is among the origins: it is still one the build ships, though its ranges are not among the claims.
 */
export async function listedListens (packets: readonly ListedSite[], say: Say = toLog): Promise<ShippedListens> {
  const { declared, unread, unreadOrigins } = await declaredByPackets(packets, say)
  return {
    origins: new Set([...declared.map(({ origin }) => origin), ...unreadOrigins]),
    claims: declared.flatMap(({ origin, declarations }) => declarations.flatMap((declaration) => listenClaimsOf(declaration, origin))),
    ...(unread > 0 && { unread })
  }
}

/**
 * The reader of the packets' listening ranges that an install asks: the packets are read at the first install that needs the ranges, and the answer is kept for the rest of the run only when it is whole. A read that
 * rejects, or that left a packet unread, is made again at the next install, so a packet that could not be read once does not leave its ranges unclaimed, or every listening install refused, until the browser restarts.
 */
export function shippedListensOf (packets: readonly ListedSite[], read: typeof listedListens = listedListens, say: Say = toLog): () => Promise<ShippedListens> {
  let kept: Promise<ShippedListens> | undefined
  return async () => {
    const reading = kept ?? read(packets, say)
    kept = reading
    try {
      const got = await reading
      if (got.unread !== undefined && kept === reading) kept = undefined
      return got
    } catch (error) {
      if (kept === reading) kept = undefined
      throw error
    }
  }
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

/** The origins the build's packets are added from: an integration of one of them came with the browser, and any other the person added. */
export function preinstalledOrigins (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): ReadonlySet<string> {
  const origins = new Set<string>()
  for (const packet of packets) {
    try {
      origins.add(originOf(packet))
    } catch {
      // An address no site can have is refused where the packet is tried; it names no origin.
    }
  }
  return origins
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
