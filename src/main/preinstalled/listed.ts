// Which packets and sites this run adds at a profile's first start, and where each one's files are read from. An ordinary build adds the packages and the sites its
// lists name, reading each from its folder of the packet store. A test build adds the packets its list names, as an ordinary build does, so every profile a spec starts
// from holds what a person's holds; the vendored sites it adds only when a spec asks (`ORIVON_TEST_PREINSTALLED_SITES`: `list` for the sites the build lists too, or the path of a JSON
// file holding `{ packets?: [{ site, directory }], sites?: [{ site, directory }], alsoPackets?: [{ site, directory }], swap?: [{ site, directory }], only?: { [folder]: [id] } }`, each `directory` a folder of the files of the packet or the site, a packet's `site.folder`
// being its package name; a `packets` key stands in for the build's own packets, `[]` adding none, an `alsoPackets` key adds its packets after the build's own, each entry of `swap` stands in for the build's packet of the same folder while the rest stay, so a spec
// can put a fixture in place of one package and keep the others, and `only` keeps just the build's packets of the folders it names, in the build's order, each adding the ids listed for it (all its ids when the list is empty), so a spec that needs one integration of one package to answer (the reader of the address its site is served from) leaves out the rest). The variable is read only where the compiled-in flag the developer
// grant uses is set: scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build. `ORIVON_TEST_PACKET_CHECKS=full` is read the same way: the build's packets are then added with every check a person's install makes, test hosts included (`ListedSite.fromBuild`).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Integration, PackageInfo } from '../../contracts/index.js'
import { RESERVED_PACKAGE_PREFIX } from '../../integrations/package-name.js'
import type { PairedNames } from '../../integrations/package-name.js'
import { PREINSTALLED_PACKETS, PREINSTALLED_SITES } from '../../packages/preinstalled.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { ShippedLook } from '../integrations/icon-vetting.js'
import type { ListedPackage } from '../integrations/package-names.js'
import { runsPrograms } from '../integrations/declared-sockets.js'
import type { PreinstalledAdd } from '../integrations/preinstalled-adds.js'
import type { CarriedRow } from '../integrations/registry-assembly.js'
import { loadRowEntryId } from '../../integrations/load-rows.js'
import type { LegCarry } from '../payments/carried-legs.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import { carriedKeysOf } from '../settings/carried-settings.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { BuiltInCarried } from '../integrations/built-in-carry.js'
import { isBuiltInCarry, isPaymentCarry, isRowCarry } from '../shipped-bundle/packet.js'
import type { PacketListing } from '../shipped-bundle/packet.js'
import { embeddedPackets } from './embedded.js'
import { factsOf } from './facts.js'
import { NO_LOOK, lookOf } from './look.js'
import type { PacketLook } from './look.js'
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
  /** The declarations of the integrations the site's listing names by id, as the build embedded them. Absent only for a site a test hands in by folder, whose checked files are read for them. */
  readonly declarations?: readonly Integration[]
  /** The manifest's `package` block, as the build embedded it; absent when the manifest has none, and for a site a test hands in by folder. */
  readonly info?: PackageInfo
  /** Set only for a packet read from the packet store the build embedded, whose files `checkSnapshot` holds to the hash the build recorded, so its first add starts no test host (`../integrations/carried-checks.ts`): the build's tests run the vectors the hosts would. Absent for a site the build vendors, for a packet a test hands in by folder, and in a test build asked for every check (`ORIVON_TEST_PACKET_CHECKS=full`). */
  readonly fromBuild?: true
}

/**
 * Whether a start adds nothing of the listed site: every integration its listing names runs a program on this computer, whose grant is severe, so the person adds it
 * from the package's page. A pass is not given such a site, and `run.ts` leaves out such a declaration of any site.
 */
export const isOfferedOnly = ({ declarations }: ListedSite): boolean => declarations !== undefined && declarations.length > 0 && declarations.every(runsPrograms)

export interface Listed {
  /** The packages the build carries, in the order they are added: each is added before the shell's first window, so the profile holds its rows when the person first sees it. */
  readonly packets: readonly ListedSite[]
  /** The sites whose files the build vendors: added in the background once the packets are. */
  readonly sites: readonly ListedSite[]
}

/** The packets of `packets` and the sites of `sites`, each read from its folder of `storeDir` when `carried` has it. */
export function listSites (packets: readonly PacketListing[], sites: readonly PreinstalledSite[], carried: readonly EmbeddedPacket[], storeDir: string): Listed {
  const from = (store: string, site: PreinstalledSite, fromBuild?: true): ListedSite => {
    const found = carried.find((packet) => packet.store === store)
    return found === undefined
      ? { site, read: undefined, namespaces: [], look: NO_LOOK, declarations: [] }
      : { site: { ...site, bundleHash: found.bundleHash }, read: async () => await readPacketFolder(join(storeDir, store)), namespaces: found.namespaces, look: found.look, declarations: found.declarations, ...(found.info === undefined ? {} : { info: found.info }), ...(fromBuild === undefined ? {} : { fromBuild }) }
  }
  return {
    packets: packets.map((packet) => from(packet.name, { address: packet.address, folder: packet.name, ids: packet.ids, ...(packet.optional === undefined ? {} : { optional: packet.optional }), ...(packet.later === undefined ? {} : { later: packet.later }), ...(packet.starts === undefined ? {} : { starts: packet.starts }), ...(packet.findsProviders === undefined ? {} : { findsProviders: packet.findsProviders }), ...(packet.ownWallet === undefined ? {} : { ownWallet: packet.ownWallet }), bundleHash: '', publisher: packet.publisher }, true)),
    sites: sites.map((site) => from(siteStore(site.folder), site))
  }
}

/**
 * The packages the list pairs with an origin: `orivon.<name>` with the origin of the packet's site, for each packet, and only these, each with the manifest's own name for the package as the
 * build embedded it. Read from the list alone, never from what a profile holds, so a package whose origin holds nothing is still one of them.
 */
export function listedPackagesOf (packets: readonly ListedSite[]): readonly ListedPackage[] {
  return packets.flatMap(({ site, look, info }): ListedPackage[] => {
    try {
      const title = look?.names[0]
      return [{ name: `${RESERVED_PACKAGE_PREFIX}${site.folder}`, origin: originOf(site), ...(title === undefined ? {} : { title }), ...(info?.summary === undefined ? {} : { summary: info.summary }), ...(info?.description === undefined ? {} : { description: info.description }) }]
    } catch {
      // An address no site can have is refused where the packet is tried; it pairs nothing.
      return []
    }
  })
}

/**
 * The packages of `listedPackagesOf` that stay on the shelf while they hold nothing: those whose packet this profile added at some time, as `added` says (the pre-install's record, which a removal
 * does not unsay; a packet that was refused or never tried is none), and, with `offers`, those the person adds themselves (`isOfferedOnly`). A private session adds nothing, so it offers none.
 */
export function shelfPackagesOf (packets: readonly ListedSite[], added: (origin: string) => boolean, offers: boolean): readonly ListedPackage[] {
  const offered = new Set(offers ? listedPackagesOf(packets.filter(isOfferedOnly)).map(({ origin }) => origin) : [])
  return listedPackagesOf(packets).filter(({ origin }) => offered.has(origin) || added(origin))
}

/** The package names the list pairs with an origin, as a question: `listedPackagesOf`, and no other site is read as holding a packet's name. */
export function pairedNamesOf (packets: readonly ListedSite[]): PairedNames {
  const pairs = new Map(listedPackagesOf(packets).map(({ name, origin }) => [name, origin]))
  return (name, origin) => pairs.get(name) === origin
}

/**
 * Whether `bundleHash` is the hash of a packet this build carries for `origin`: what lets the hosts of the browser's own packages share a process
 * (`../integration-host/share-group.ts`). It reads the lists alone, so a package whose files a person added from elsewhere is none, and a site the
 * build vendors is another publisher's code and is none either. The icons alone ask it of the sites too, handed in with the packets: a site's pinned icon is what the build vouched for.
 */
export function carriedPacketsOf (packets: readonly ListedSite[]): (origin: string, bundleHash: string) => boolean {
  const carried = new Set(packets.flatMap(({ site, read }) => {
    try {
      return read === undefined || site.bundleHash === '' ? [] : [JSON.stringify([originOf(site), site.bundleHash])]
    } catch {
      // An address no site can have is refused where the packet is tried; it carries nothing.
      return []
    }
  }))
  return (origin, bundleHash) => carried.has(JSON.stringify([origin, bundleHash]))
}

/** Where each of `packets` has its integrations added from, and which ids: what a choice held under an older name is read against, before any row is added. */
export function addsOf (packets: readonly ListedSite[]): readonly PreinstalledAdd[] {
  return packets.flatMap(({ site }) => {
    try {
      return [{ origin: originOf(site), ids: site.ids, ...(site.findsProviders === undefined ? {} : { findsProviders: site.findsProviders }) }]
    } catch {
      // An address no site can have is refused where the packet is tried; it adds nothing.
      return []
    }
  })
}

/** Where a packet whose files could not be read is said, with its folder and why: the log, unless a caller says otherwise. */
export type Say = (line: string) => void
const toLog: Say = (line) => { console.warn(line) }
const UNREAD_SUMMARY = 'The files of a package this browser carries could not be read or are not the ones this build lists, so its integrations are not added until they are. Reinstalling Orivon repairs its files.'

/** Says that the package of `folder` could not be read, in the log and as a note a report can be about. */
function unreadPacket (folder: string, why: string, say: Say): void {
  say(`[preinstalled] the package ${folder} was not read: ${why}`)
  noteProblem({ area: 'integration', code: 'packet-unread', summary: UNREAD_SUMMARY, detail: `${folder}: ${why}` })
}

/** What the packets the build lists say of themselves: their declarations, `package` blocks and look, as the build embedded them. */
export interface ListedReading {
  /** The declarations of the integrations the listings name by id. */
  readonly declarations: readonly Integration[]
  /** The names, marks and own-mark words of every integration and package the manifests declare, the ones a listing leaves for the person to add as well. */
  readonly look: ShippedLook
  /** The `package` block of each packet's manifest, with the package name and origin the list pairs it with: none for a packet whose manifest has no block, and for a packet handed in by folder whose files were not read. */
  readonly blocks: readonly CarriedBlock[]
}

/** What the build's own manifest says of a package it carries (`Manifest.package`), under the name and origin its list pairs. */
export interface CarriedBlock {
  readonly name: string
  readonly origin: string
  readonly info: PackageInfo
}

/** What one packet says of itself: the integrations its listing names by id, its look and its `package` block. */
interface PacketReading {
  /** The origin the packet is added from; absent when its address is one no site can have. */
  readonly origin: string | undefined
  readonly declarations: readonly Integration[]
  readonly look: PacketLook
  /** The manifest's `package` block, when the manifest has one. */
  readonly info?: PackageInfo
}

const originOrUndefined = (site: PreinstalledSite): string | undefined => {
  try {
    return originOf(site)
  } catch {
    return undefined
  }
}

/**
 * What one packet says of itself. A packet the build embedded its facts for (declarations and look, with its `package` block when the manifest has one) gives them as they are, and none of its files is read:
 * the files are checked against the build's hash where the packet is tried, and a packet whose files are damaged keeps its declarations and look here, as the build's manifest, which that hash vouches for, gave them.
 * A packet handed in without them (a test's folder) has its declarations, look and block read from its files once they are checked against the hash the build embedded, and has none when the files differ, are
 * missing or cannot be read.
 */
async function readPacket ({ site, read, look, declarations, info }: ListedSite, say: Say): Promise<PacketReading> {
  if (look !== undefined && declarations !== undefined) {
    return { origin: originOrUndefined(site), declarations: declarations.filter((declaration) => site.ids.includes(declaration.id)), look, ...(info === undefined ? {} : { info }) }
  }
  const without: Pick<PacketReading, 'declarations' | 'look'> = { declarations: [], look: look ?? NO_LOOK }
  if (read === undefined) return { ...without, origin: undefined }
  let origin: string | undefined
  try {
    origin = originOf(site)
    const files = await checkSnapshot(site, await read())
    const found = await listedFiles(origin, files)
    if (!found.ok) {
      unreadPacket(site.folder, found.reason, say)
      return { ...without, origin }
    }
    const { manifest, listed } = found
    return { origin, ...factsOf(manifest, site.ids), look: look ?? lookOf(origin, manifest, listed) }
  } catch (error) {
    unreadPacket(site.folder, String(error), say)
    return { ...without, origin }
  }
}

/**
 * What the packets declare of the integrations their listings name by id, how they look (every name and mark they ship) and what their `package` blocks say. All of it is the build's own,
 * as it embedded it, so an ordinary start reads no file of any packet, and a packet whose files are damaged is read as one whose files are whole: the run refuses it where it is tried.
 * Only a packet handed in without the build's facts (a test's folder) is read from its files, checked against the hash the build embedded: one whose files are missing or differ declares nothing, is said in `say`
 * and noted for a report. Never rejects.
 */
export async function readListed (packets: readonly ListedSite[], say: Say = toLog): Promise<ListedReading> {
  const each = await Promise.all(packets.map(async (one) => await readPacket(one, say)))
  const blocks = packets.flatMap(({ site }, at): CarriedBlock[] => {
    const { origin, info } = each[at] ?? {}
    return origin === undefined || info === undefined ? [] : [{ name: `${RESERVED_PACKAGE_PREFIX}${site.folder}`, origin, info }]
  })
  return { declarations: each.flatMap((one) => one.declarations), look: { names: each.flatMap((one) => one.look.names), marks: each.flatMap((one) => one.look.marks), words: each.flatMap((one) => one.look.words ?? []) }, blocks }
}

/** The declarations of the integrations the packets' listings name by id, as `readListed` has them. */
export async function listedDeclarations (packets: readonly ListedSite[], say: Say = toLog): Promise<readonly Integration[]> {
  return (await readListed(packets, say)).declarations
}

/**
 * The earlier built-in rows the build's packets took over (a `RowCarry`'s row, and the row of a payment service that a `PaymentCarry` names), each with the id the registry gives the row that did: `origin#declaration@record.row`, the origin the packet is
 * added from. What a profile kept for an earlier row is read against this once its packet's rows are in the registry (`IntegrationsService.carryModes`).
 */
export function rowCarriesOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly CarriedRow[] {
  const { rows } = carriedKeysOf(packets)
  const earlier = paymentCarriesOf(packets).map(({ payment, to }): CarriedRow => ({ from: payment, entry: payment, to }))
  return [...packets.flatMap((packet) => {
    try {
      const origin = originOf(packet)
      return (packet.carries ?? []).filter(isRowCarry).map((carry) => ({ from: carry.from, to: loadRowEntryId(origin, carry.declaration, carry.record, carry.row), ...(carry.setting === undefined || !rows.has(carry.setting.key) ? {} : { setting: carry.setting }) }))
    } catch {
      // An address no site can have is refused where the packet is tried; it carries nothing.
      return []
    }
  }), ...earlier, ...builtInCarriesOf(packets).map(({ row, to }): CarriedRow => ({ from: row, entry: row, to, privateWindows: true }))]
}

/** The built-in rows of earlier versions that declarations of the build's packets took over (`BuiltInCarry`): the earlier row, the id the new row has, and the principals the two run as. */
export function builtInCarriesOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly (BuiltInCarried & { readonly row: string, readonly to: string })[] {
  return packets.flatMap((packet) => {
    try {
      const origin = originOf(packet)
      return (packet.carries ?? []).filter(isBuiltInCarry).flatMap(({ builtIn, earlierOrigin, declaration }) => {
        const was = integrationPrincipal(earlierOrigin, declaration)
        const now = integrationPrincipal(origin, declaration)
        return was === null || now === null ? [] : [{ row: builtIn, to: `${origin}#${declaration}`, was, now }]
      })
    } catch {
      return []
    }
  })
}

/** The payment services of earlier versions that declarations of the build's packets took over, each with the id the facilitator has now (`origin#declaration`). */
export function paymentCarriesOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly LegCarry[] {
  return packets.flatMap((packet) => {
    try {
      const origin = originOf(packet)
      return (packet.carries ?? []).filter(isPaymentCarry).map(({ payment, declaration, beside, leg, earlier, keepsUnread }): LegCarry => ({ payment, to: `${origin}#${declaration}`, ...(keepsUnread === undefined ? {} : { keepsUnread }), ...(beside === undefined ? {} : { beside }), leg, ...(earlier === undefined ? {} : { earlier }) }))
    } catch {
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

/** `listed` with nothing vouched for: every packet is added with every check a person's install makes. */
const unvouched = (listed: Listed): Listed => ({ ...listed, packets: listed.packets.map(({ fromBuild: _vouched, ...rest }) => rest) })

export function listedSites (env: NodeJS.ProcessEnv = process.env): Listed {
  if (!SEAM_ENABLED) return compiled()
  const listed = seamed(env)
  return env['ORIVON_TEST_PACKET_CHECKS']?.trim() === 'full' ? unvouched(listed) : listed
}

/** The lists a test build reads from `ORIVON_TEST_PREINSTALLED_SITES`. */
function seamed (env: NodeJS.ProcessEnv): Listed {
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

/**
 * `packets` with each of `swap` in the place of the packet of its own folder; a swap whose folder no packet has is left out, so a fixture never adds a package.
 * A fixture standing in for the build's own wallet is that wallet.
 */
function swapped (packets: readonly ListedSite[], swap: readonly ListedSite[]): readonly ListedSite[] {
  return packets.map((packet) => {
    const found = swap.find((each) => each.site.folder === packet.site.folder)
    if (found === undefined) return packet
    return packet.site.ownWallet === true ? { ...found, site: { ...found.site, ownWallet: true } } : found
  })
}
