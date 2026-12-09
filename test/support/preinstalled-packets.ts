// What a spec reads when it must tell the integrations and extensions a profile holds from its first start apart from the ones the spec adds itself. A test build adds
// the packets its list names (`src/packages/preinstalled.ts`) to every new profile, as a person's profile gets them, so each of them is a row, or an extension, before the
// first line of a spec runs. The rows are read from what the build lists (the packets' origins and ids), never from a list of names kept here, so a packet added to the
// build is told apart with no change to a spec.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { fitsDeclaration, keysOf, pageKey } from '../../src/integrations/registry-model.js'
import type { IntegrationEntry } from '../../src/integrations/registry-model.js'
import { readRegistry } from '../../src/main/extensions/registry-runner.js'
import type { InstalledExtension } from '../../src/main/extensions/registry.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { PREINSTALLED_FILE } from '../../src/main/preinstalled/record.js'
import { PACKETS_DIR, readPacketFolder } from '../../src/main/preinstalled/store.js'
import { MANIFEST_PATH } from '../../src/broker/policy/canonical-path.js'
import { listedFiles } from '../../src/main/shipped-bundle/listed-files.js'
import type { PacketListing } from '../../src/main/shipped-bundle/packet.js'
import { integrationIdOf } from '../../src/trust/integration-subject.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { EXTENSIONS_PACKET } from '../../src/packages/extensions/main/index.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { writeListing } from '../integrations/preinstalled-support.js'
import type { Listing } from '../integrations/preinstalled-support.js'
import { profileDirOf } from './launch-electron.mjs'

/** The origins of the sites the packets of this build are added from. */
export const PACKET_ORIGINS: readonly string[] = PREINSTALLED_PACKETS.map((packet) => originOf(packet))

/** Whether `principal` (`integration:<origin>#<declaration id>`) is an integration a packet of this build adds: its host may run in a fresh profile, so a spec about the hosts of its own integrations leaves these out. */
export const isPacketPrincipal = (principal: string): boolean => PACKET_ORIGINS.some((origin) => principal.startsWith(`integration:${origin}#`))

/** Whether `url` is an address of a site a packet of this build is added from (the page of one of its integrations' hosts, which may run in a fresh profile). */
export const isPacketHostUrl = (url: string): boolean => PACKET_ORIGINS.some((origin) => url === origin || url.startsWith(`${origin}/`))

/** The id of every row a packet adds at a profile's first start: `<origin>#<declaration id>`, for each id its listing names. */
const PACKET_ROW_IDS: ReadonlySet<string> = new Set(PREINSTALLED_PACKETS.flatMap((packet) => packet.ids.map((id) => `${originOf(packet)}#${id}`)))

/**
 * Whether the row is one a packet of this build added at the profile's first start, and no spec's. A row a declaration brings under an id of its own (a protocol's) is
 * `<origin>#<declaration id>@<record>`, and belongs to the declaration the packet lists (`declarationIdOf`).
 */
export const isPacketRow = (entry: Pick<IntegrationEntry, 'id'>): boolean => [...PACKET_ROW_IDS].some((id) => entry.id === id || entry.id.startsWith(`${id}@`))

/**
 * The identifier a Web3 Score provider files the integration `declarationId` of a packet under: `integration:<bundle hash>#<id>`, the bundle hash read from the files the build embedded for
 * the packet (`out/main/packets/<name>/`), which is the hash the packet's grant record holds once a profile has added it. Known before a launch, so a provider can be given a verdict on it at once.
 */
export async function packetIntegrationId (packet: Pick<PacketListing, 'name' | 'address'>, declarationId: string): Promise<string> {
  const read = await listedFiles(originOf(packet), await readPacketFolder(resolve('out/main', PACKETS_DIR, packet.name)))
  if (!read.ok) throw new Error(`${packet.name}: ${read.reason}`)
  return integrationIdOf({ kind: 'pinned', bundleHash: read.bundleHash, declarationId }) ?? ''
}

/** One integration a packet adds, as its manifest declares it: the fields a spec reads to tell the packets of a build apart by what they are. */
export interface PacketDeclaration { readonly id: string, readonly type: string, readonly name: string, readonly address?: string }

/**
 * The integrations a packet's listing adds (`ids`), read from the manifest the build embedded for the packet (`out/main/packets/<name>/`), so a spec tells a packet that carries an
 * extension, or a Web3 Score provider, from the others by what its manifest declares and never by its name.
 */
export async function packetDeclarations (packet: Pick<PacketListing, 'name' | 'ids'>): Promise<readonly PacketDeclaration[]> {
  const files = await readPacketFolder(resolve('out/main', PACKETS_DIR, packet.name))
  const bytes = files.get(MANIFEST_PATH)
  if (bytes === undefined) throw new Error(`${packet.name}: the embedded files hold no ${MANIFEST_PATH}`)
  const manifest = JSON.parse(new TextDecoder().decode(bytes)) as { integrations?: ReadonlyArray<Record<string, unknown>> }
  return (manifest.integrations ?? [])
    .filter((declaration) => packet.ids.includes(String(declaration['id'])))
    .map((declaration) => ({ id: String(declaration['id']), type: String(declaration['type']), name: String(declaration['name'] ?? ''), ...(typeof declaration['address'] === 'string' ? { address: declaration['address'] } : {}) }))
}

/** The rows of `installed.json` a spec's installs added: every installed row but the packets'. */
export const installedRows = (userData: string): readonly IntegrationEntry[] => readInstalledEntries(userData).filter((entry) => !isPacketRow(entry))

/**
 * What is wrong with the rows an added integration holds under its id, in words; none when it holds one row for each key its own declaration lists (`keysOf`, or the page key of a dashboard that is its package's page) and no key twice.
 * A network node that answers two codes is two rows under one id, one for each code, because the order of nodes is kept for each code.
 */
export function rowFaultsOfId (rows: ReadonlyArray<Omit<IntegrationEntry, 'installedAt'>>, id: string): string[] {
  const held = rows.filter((row) => row.id === id)
  const [first] = held
  if (first === undefined) return ['no row']
  if (first.builtIn || first.declaration === undefined) return ['a row that holds no declaration']
  const declaration = first.declaration
  const keys = held.map((row) => row.key)
  // A dashboard that is the page its package shows is added under the page's own key, in place of the key its declaration lists (`rowKeysOf`).
  const listed = keysOf(declaration).filter((each) => !(declaration.type === 'dashboard' && keys.includes(pageKey(declaration.id))))
  const faults: string[] = []
  for (const key of listed.filter((each) => !keys.includes(each))) faults.push(`no row for ${key}`)
  for (const key of new Set(keys.filter((each) => !fitsDeclaration(declaration, each)))) faults.push(`a row for ${key}, which the declaration does not list`)
  for (const key of new Set(keys.filter((each, index) => keys.indexOf(each) !== index))) faults.push(`${key} twice`)
  if (held.some((row) => row.declarationHash !== first.declarationHash)) faults.push('rows of two declarations')
  return faults
}

/** The ids of the rows a spec's installs added, each once, sorted. */
export const installedIds = (userData: string): string[] => [...new Set(installedRows(userData).map((entry) => entry.id))].sort()

/** The rows the packets of this build added, each id once, sorted. */
export const packetRowIds = (userData: string): string[] => [...new Set(readInstalledEntries(userData).filter(isPacketRow).map((entry) => entry.id))].sort()

/** The id of the row `declarationId` of a packet adds at a profile's first start (`<origin>#<declaration id>`), read from the packet's listing, so a spec that names the row never spells the address. */
export const packetRowId = (packet: Pick<(typeof PREINSTALLED_PACKETS)[number], 'address'>, declarationId: string): string => `${originOf(packet)}#${declarationId}`

/** Whether the extension is one a packet carries: its registry entry names a site the build lists as its source. */
export const isPacketExtension = (entry: InstalledExtension): boolean => entry.source.kind === 'site' && PACKET_ORIGINS.includes(entry.source.origin)

/** The extensions of the profile folder's registry a spec's installs added: every extension but the ones a packet carries. */
export const installedExtensions = (userData: string): readonly InstalledExtension[] => readRegistry(userData).filter((entry) => !isPacketExtension(entry))

/** The ids of the extensions the packets of this build carry in the running browser's profile: the ones a count of what a spec seeded or installed leaves out. */
export function packetExtensionIds (app: ElectronApplication): string[] {
  const profile = profileDirOf(app)
  return profile === undefined ? [] : readRegistry(profile).filter(isPacketExtension).map((entry) => entry.id)
}

/** The ids of the extensions the running browser has loaded, but the ones a packet carries: what a spec that seeded or installed extensions counts. */
export async function loadedExtensionIds (app: ElectronApplication): Promise<string[]> {
  const packetIds = new Set(packetExtensionIds(app))
  const loaded = await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().map((extension) => extension.id))
  return loaded.filter((id) => !packetIds.has(id))
}

/** How many extensions the running browser has loaded, but the ones a packet carries. */
export const loadedExtensionCount = async (app: ElectronApplication): Promise<number> => (await loadedExtensionIds(app)).length

/**
 * The listing a launch is given when the packets are not what the spec is about and would stand among the rows or extensions it counts: the build's packets are left out of
 * the first start. A launch with `env` of the listing adds none of them; `dispose` removes the listing's folder once the launch has closed.
 */
export const withoutPackets = (): Listing => writeListing([], [])

/**
 * The listing a launch is given when the packets are not what the spec is about but one integration of one of them is what it reads through: the build adds the packets of the folders `only` names (a package's name
 * without `orivon.`) as it has them, each adding just the ids listed for it, and no other packet. A site served from the address of its own content is read by the IPFS package's reader, so a spec that installs one
 * adds that reader and leaves the package's node, and every other packet, out: a node that stands Off for its reading row shows a card of its own.
 */
export const withOnlyPackets = (only: Readonly<Record<string, readonly string[]>>): Listing => writeListing([], undefined, undefined, false, only)

/**
 * Writes the profile's record of the sites tried as the browser leaves it for a packet that was added and then removed by the person: `packet` is held and is not added at the
 * first start. A spec that seeds a profile with a person's own extensions leaves the browser's default extension out this way, so the profile holds those alone.
 */
export function keepPacketOut (userData: string, packet: Pick<typeof EXTENSIONS_PACKET, 'address'>): void {
  const file = join(userData, 'integrations', PREINSTALLED_FILE)
  const earlier = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { origins?: string[] }).origins ?? [] : []
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(file, JSON.stringify({ version: 1, origins: [...earlier.filter((entry) => !entry.startsWith(`${originOf(packet)} `)), `${originOf(packet)} present 1`] }))
}

/** A profile with the extensions a spec seeded holds those and not the default extension the build carries. */
export const keepDefaultExtensionOut = (userData: string): void => { keepPacketOut(userData, EXTENSIONS_PACKET) }
