// What the specs of the pre-installed sites share: a fixture site or packet listed the way the build lists one, its files written to a folder as the build
// writes them to the packet store, handed to a launch through the test build's own variable, and what the profile holds afterwards (the record of the sites
// tried, the names of the packages, and the rows and records an add wrote). A fixture packet's `folder` is its package name without the `orivon.` in front.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { bundleTree } from '../../src/broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../../src/broker/policy/canonical-path.js'
import type { AddressListPath } from '../../src/contracts/index.js'
import type { Publisher } from '../../src/integrations/publisher.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { checkSnapshot } from '../../src/main/preinstalled/snapshot.js'
import { PACKETS_DIR, readPacketFolder } from '../../src/main/preinstalled/store.js'
import type { PacketListing } from '../../src/main/shipped-bundle/packet.js'
import type { PreinstalledSite } from '../../src/main/preinstalled/sites.js'

const DDOC = '.well-known/orivon-ddoc.json'
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The site as the build would list it from `files` (path without a leading slash -> text), with the files it would write to the packet store. */
export async function listFixtureSite (address: string, ids: readonly string[], files: Record<string, string>, publisher: Publisher, folder = 'fixture'): Promise<{ site: PreinstalledSite, files: ReadonlyMap<string, Uint8Array> }> {
  const bytes = new Map(Object.entries(files).map(([path, text]) => [`/${path}`, encode(text)]))
  const tree = await bundleTree([...bytes].filter(([path]) => path !== `/${DDOC}`).map(([path, content]) => ({ path, content })))
  const site: PreinstalledSite = { address, folder, ids, bundleHash: tree.root, publisher }
  return { site, files: await checkSnapshot(site, bytes) }
}

export interface Listing {
  /** The environment a launch is given so it adds these sites, and no others, at its first start. */
  readonly env: { readonly ORIVON_TEST_PREINSTALLED_SITES: string }
  readonly dispose: () => void
}

type Fixture = Awaited<ReturnType<typeof listFixtureSite>>

/** `packet` listed as the build's own wallet is, whose first start may give it the person's keys, addresses and payments with nobody asked; any other packet that would be given them is not added. */
export const asOwnWallet = <T extends Pick<Fixture, 'site'>>(packet: T): T => ({ ...packet, site: { ...packet.site, ownWallet: true } })

/**
 * The listing a launch is given: the vendored `sites` and, added before the first web page and holding their `orivon.<folder>` names, the `packets` that stand in for the build's own (absent: the build's own
 * are added). Each of `swap` stands in for the build's packet of the same folder while the others are added as they are; it is read only where `packets` is absent.
 * `alongside` adds the `packets` to the build's own instead, for a spec whose subject is not the packets the build carries and whose names the build's resolvers answer (the ENS package answers `.eth`).
 * `only` keeps just the build's own packets of the folders it names, each adding the ids listed for it (all of its ids when the list is empty), and adds no other; it is read only where `packets` is absent.
 */
export function writeListing (sites: readonly Fixture[], packets?: readonly Fixture[], swap?: readonly Fixture[], alongside = false, only?: Readonly<Record<string, readonly string[]>>): Listing {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-preinstalled-'))
  const path = join(folder, 'sites.json')
  let count = 0
  const written = (fixtures: readonly Fixture[]) => fixtures.map(({ site, files }) => {
    const directory = join(folder, String(count++))
    for (const [file, bytes] of files) {
      mkdirSync(dirname(join(directory, file)), { recursive: true })
      writeFileSync(join(directory, file), bytes)
    }
    return { site, directory }
  })
  writeFileSync(path, JSON.stringify({ sites: written(sites), ...(packets === undefined ? {} : { [alongside ? 'alsoPackets' : 'packets']: written(packets) }), ...(swap === undefined ? {} : { swap: written(swap) }), ...(only === undefined ? {} : { only }) }))
  return { env: { ORIVON_TEST_PREINSTALLED_SITES: path }, dispose: () => { rmSync(folder, { recursive: true, force: true }) } }
}

/** The package name the profile keeps for `origin` (`integrations/package-names.json`); undefined while it keeps none. */
export function packageNameOf (userData: string, origin: string): string | undefined {
  try {
    const file = JSON.parse(readFileSync(join(userData, 'integrations', 'package-names.json'), 'utf8')) as { packages?: unknown }
    const kept = (Array.isArray(file.packages) ? file.packages : []) as Array<{ origin?: unknown, name?: unknown }>
    const name = kept.find((record) => record.origin === origin)?.name
    return typeof name === 'string' ? name : undefined
  } catch {
    return undefined
  }
}

/** How the profile's record says the last try of `origin` ended (the entry is `<origin> <outcome> <tries>`); undefined while it holds none. */
export function recordedOutcome (userData: string, origin: string): string | undefined {
  try {
    const file = JSON.parse(readFileSync(join(userData, 'integrations', 'preinstalled-sites.json'), 'utf8')) as { origins?: unknown }
    const entry = (Array.isArray(file.origins) ? file.origins : []).find((each): each is string => typeof each === 'string' && each.startsWith(`${origin} `))
    return entry?.slice(origin.length + 1).replace(/ \d+$/, '')
  } catch {
    return undefined
  }
}

/** How many tries the record holds for `origin` (the entry is `<origin> <outcome> <tries>`); 0 while it holds none. */
export function recordedTries (userData: string, origin: string): number {
  try {
    const file = JSON.parse(readFileSync(join(userData, 'integrations', 'preinstalled-sites.json'), 'utf8')) as { origins?: unknown }
    const entry = (Array.isArray(file.origins) ? file.origins : []).find((each): each is string => typeof each === 'string' && each.startsWith(`${origin} `))
    return Number(/ (\d+)$/.exec(entry ?? '')?.[1] ?? 0)
  } catch {
    return 0
  }
}

/** The rows the sites added, as the registry file holds them, without the time each was written. */
export const siteRows = (userData: string, origin: string) => readInstalledEntries(userData).filter((entry) => !entry.builtIn && entry.origin === origin).map(({ installedAt: _installedAt, ...rest }) => rest)

/** The records of the sites' integrations, without the times each was granted and tested and the publisher read. */
export const siteRecords = (userData: string, origin: string) => readStoredGrants(userData).filter((record) => record.origin === origin).map(({ grantedAt: _grantedAt, conformance, publisher: _publisher, ...rest }) => ({ ...rest, conformance: conformance === undefined ? undefined : { ...conformance, at: 0 } }))

/** One integration a packet adds, as its manifest declares it: the fields a spec reads to tell the packets of a build apart by what they are. */
export interface PacketDeclaration { readonly id: string, readonly type: string, readonly name: string, readonly address?: string, /** The schemes a protocol declaration serves. */ readonly schemes?: readonly string[], /** The codes a declaration lists. */ readonly codes?: readonly string[], /** The paths of an Address list that is data. */ readonly paths?: readonly AddressListPath[], /** It names a program to run (`capabilities.native`). */ readonly program?: true }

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
    .map((declaration) => ({ ...(((declaration['capabilities'] as { native?: { programs?: readonly unknown[] } } | undefined)?.native?.programs?.length ?? 0) > 0 ? { program: true as const } : {}), id: String(declaration['id']), type: String(declaration['type']), name: String(declaration['name'] ?? ''), ...(typeof declaration['address'] === 'string' ? { address: declaration['address'] } : {}), ...(Array.isArray(declaration['schemes']) ? { schemes: declaration['schemes'].map(String) } : {}), ...(Array.isArray(declaration['codes']) ? { codes: declaration['codes'].map(String) } : {}), ...(Array.isArray(declaration['paths']) ? { paths: declaration['paths'] as AddressListPath[] } : {}) }))
}

/** A packet whose every listed integration runs a program on this computer: the build carries it and no start adds it, since that grant is asked of the person. */
export const addedByNoStart = (declared: readonly PacketDeclaration[]): boolean => declared.length > 0 && declared.every((declaration) => declaration.program === true)
