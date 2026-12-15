// Which packets and sites this run adds at a profile's first start, and where each one's files are read from. An ordinary build adds the packages and the sites its
// lists name, reading each from its folder of the packet store. A test build adds the packets its list names, as an ordinary build does, so every profile a spec starts
// from holds what a person's holds; the vendored sites it adds only when a spec asks (`ORIVON_TEST_PREINSTALLED_SITES`: `list` for the sites the build lists too, or the path of a JSON
// file holding `{ packets?: [{ site, directory }], sites?: [{ site, directory }], alsoPackets?: [{ site, directory }], swap?: [{ site, directory }], only?: { [folder]: [id] } }`, each `directory` a folder of the files of the packet or the site, a packet's `site.folder`
// being its package name; a `packets` key stands in for the build's own packets, `[]` adding none, an `alsoPackets` key adds its packets after the build's own, each entry of `swap` stands in for the build's packet of the same folder while the rest stay, so a spec
// can put a fixture in place of one package and keep the others, and `only` keeps just the build's packets of the folders it names, in the build's order, each adding the ids listed for it (all its ids when the list is empty), so a spec that needs one integration of one package to answer (the reader of the address its site is served from) leaves out the rest). The variable is read only where the compiled-in flag the developer
// grant uses is set: scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Integration, PackageInfo } from '../../contracts/index.js'
import { RESERVED_PACKAGE_PREFIX } from '../../integrations/package-name.js'
import type { PairedNames } from '../../integrations/package-name.js'
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { SCORE_KEY } from '../integrations/builtins/scores.js'
import { listenClaimsOf } from '../integrations/listen-claims.js'
import type { ShippedListens } from '../integrations/listen-claims.js'
import type { ShippedLook } from '../integrations/icon-vetting.js'
import type { ListedPackage } from '../integrations/package-names.js'
import type { PreinstalledAdd } from '../integrations/preinstalled-adds.js'
import type { CarriedRow } from '../integrations/registry-assembly.js'
import { loadRowEntryId } from '../../integrations/load-rows.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import { carriedKeysOf } from '../settings/carried-settings.js'
import { isRowCarry } from '../shipped-bundle/packet.js'
import type { PacketListing } from '../shipped-bundle/packet.js'
import { embeddedPackets } from './embedded.js'
import { NO_LOOK, lookOf } from './look.js'
import type { PacketLook } from './look.js'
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

/** Where a packet whose files could not be read is said, with its folder and why: the log, unless a caller says otherwise. */
export type Say = (line: string) => void
const toLog: Say = (line) => { console.warn(line) }
const UNREAD_SUMMARY = 'A package this browser carries could not be read, so an integration from outside it that asks to listen on a range of ports that does not lie inside a single range its origin holds already is not added or updated until it can be, while one whose every range lies inside a range its origin holds is let through. Reinstalling Orivon repairs its files.'

/** Says that the package of `folder` could not be read for the ports it declares to listen on, in the log and as a note a report can be about. */
function unreadPacket (folder: string, why: string, say: Say): void {
  say(`[preinstalled] the package ${folder} was not read for the ports it declares to listen on: ${why}`)
  noteProblem({ area: 'integration', code: 'packet-unread', summary: UNREAD_SUMMARY, detail: `${folder}: ${why}` })
}

/** What the packets the build lists say of themselves: their declarations and `package` blocks, read from their files, and their look, as the build embedded it. */
export interface ListedReading {
  /** The declarations of the integrations the listings name by id. */
  readonly declarations: readonly Integration[]
  /** The names, marks and own-mark words of every integration and package the manifests declare, the ones a listing leaves for the person to add as well. */
  readonly look: ShippedLook
  /** The `package` block of each read packet's manifest, with the package name and origin the list pairs it with: none for a packet whose files were not read or whose manifest has no block. */
  readonly blocks: readonly CarriedBlock[]
  /** The origins of the packets whose listed integrations include a Web3 Score provider: a score lookup made while a try of one of them is in hand waits for it (`joining.ts`). */
  readonly providers: readonly string[]
}

/** What the build's own manifest says of a package it carries (`Manifest.package`), under the name and origin its list pairs. */
export interface CarriedBlock {
  readonly name: string
  readonly origin: string
  readonly info: PackageInfo
}

/** What one packet's files gave: the integrations its listing names by id, its look, and whether the files could be read. */
interface PacketReading {
  /** The origin the packet is added from; absent when its address is one no site can have. */
  readonly origin: string | undefined
  readonly declarations: readonly Integration[]
  readonly look: PacketLook
  /** The manifest's `package` block, when the files were read and the manifest has one. */
  readonly info?: PackageInfo
  /** The listed integrations include a Web3 Score provider. */
  readonly providers?: true
  /** `read` when the files checked and were read; `unread` when they did not (the packet is still one the build ships); `absent` when the build embedded none for it. */
  readonly state: 'read' | 'unread' | 'absent'
}

/**
 * What one packet says of itself. Its declarations are read from its files once they are checked against the hash the build embedded, and are none when the files differ, are missing or
 * cannot be read. Its look is the one the build embedded, so a packet whose files are damaged keeps its place in the look; a packet handed in with no look (a test's folder) is read from its
 * checked files and has none when they fail.
 */
async function readPacket ({ site, read, look }: ListedSite, say: Say): Promise<PacketReading> {
  const without: Pick<PacketReading, 'declarations' | 'look'> = { declarations: [], look: look ?? NO_LOOK }
  if (read === undefined) return { ...without, origin: undefined, state: 'absent' }
  let origin: string | undefined
  try {
    origin = originOf(site)
    const files = await checkSnapshot(site, await read())
    const found = await listedFiles(origin, files)
    if (!found.ok) {
      unreadPacket(site.folder, found.reason, say)
      return { ...without, origin, state: 'unread' }
    }
    const { manifest, listed } = found
    const declarations = (manifest.integrations ?? []).filter((declaration) => site.ids.includes(declaration.id))
    return { origin, declarations, look: look ?? lookOf(origin, manifest, listed), ...(manifest.package === undefined ? {} : { info: manifest.package }), ...(declarations.some((declaration) => declaration.type === SCORE_KEY) ? { providers: true as const } : {}), state: 'read' }
  } catch (error) {
    unreadPacket(site.folder, String(error), say)
    return { ...without, origin, state: 'unread' }
  }
}

/**
 * What the packets declare of the integrations their listings name by id, and how they look (every name and mark they ship). The declarations are read from their files after the files
 * are checked against the hash the build embedded: a packet whose files are missing or differ declares nothing here, is said in `say` and noted for a report, and the run refuses it where it is tried.
 * The look is the build's, whatever the files are. Never rejects.
 */
export async function readListed (packets: readonly ListedSite[], say: Say = toLog): Promise<ListedReading> {
  const each = await Promise.all(packets.map(async (one) => await readPacket(one, say)))
  const blocks = packets.flatMap(({ site }, at): CarriedBlock[] => {
    const { origin, info } = each[at] ?? {}
    return origin === undefined || info === undefined ? [] : [{ name: `${RESERVED_PACKAGE_PREFIX}${site.folder}`, origin, info }]
  })
  const providers = each.flatMap((one) => one.providers === true && one.origin !== undefined ? [one.origin] : [])
  return { declarations: each.flatMap((one) => one.declarations), look: { names: each.flatMap((one) => one.look.names), marks: each.flatMap((one) => one.look.marks), words: each.flatMap((one) => one.look.words ?? []) }, blocks, providers }
}

/** The declarations of the integrations the packets' listings name by id, read from the checked files. */
export async function listedDeclarations (packets: readonly ListedSite[], say: Say = toLog): Promise<readonly Integration[]> {
  return (await readListed(packets, say)).declarations
}

/**
 * The ranges the packets declare to listen on, and the origins they are added from, decided from the same declarations; `unread` says how many packets with files could not be read now, and is absent when none.
 * The origin of a packet that could not be read is among the origins: it is still one the build ships, though its ranges are not among the claims.
 */
export async function listedListens (packets: readonly ListedSite[], say: Say = toLog): Promise<ShippedListens> {
  const each = await Promise.all(packets.map(async (one) => await readPacket(one, say)))
  const unread = each.filter((one) => one.state === 'unread').length
  return {
    origins: new Set(each.flatMap(({ origin, state }) => state !== 'absent' && origin !== undefined ? [origin] : [])),
    claims: each.flatMap(({ origin, declarations, state }) => state === 'read' && origin !== undefined ? declarations.flatMap((declaration) => listenClaimsOf(declaration, origin)) : []),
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
  const { rows } = carriedKeysOf(packets)
  return packets.flatMap((packet) => {
    try {
      const origin = originOf(packet)
      return (packet.carries ?? []).filter(isRowCarry).map((carry) => ({ from: carry.from, to: loadRowEntryId(origin, carry.declaration, carry.record, carry.row), ...(carry.setting === undefined || !rows.has(carry.setting.key) ? {} : { setting: carry.setting }) }))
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
  const { packets, alsoPackets, sites, swap, only } = JSON.parse(readFileSync(asked, 'utf8')) as { readonly packets?: Folders, readonly alsoPackets?: Folders, readonly sites?: Folders, readonly swap?: Folders, readonly only?: Readonly<Record<string, readonly string[]>> }
  const read = (listed: Folders | undefined): readonly ListedSite[] => (listed ?? []).map(({ site, directory }) => ({ site, read: async () => await readPacketFolder(directory) }))
  const own = only === undefined ? compiled().packets : compiled().packets.flatMap((packet) => {
    const ids = only[packet.site.folder]
    return ids === undefined ? [] : [ids.length === 0 ? packet : { ...packet, site: { ...packet.site, ids } }]
  })
  return { packets: packets === undefined ? [...swapped(own, read(swap)), ...read(alsoPackets)] : read(packets), sites: read(sites) }
}

/** `packets` with each of `swap` in the place of the packet of its own folder; a swap whose folder no packet has is left out, so a fixture never adds a package. */
function swapped (packets: readonly ListedSite[], swap: readonly ListedSite[]): readonly ListedSite[] {
  return packets.map((packet) => swap.find((each) => each.site.folder === packet.site.folder) ?? packet)
}
