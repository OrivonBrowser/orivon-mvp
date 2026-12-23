// The files of the sites this build pre-installs, made for the browser to carry. Two kinds of site: a vendored site's folder under resources/preinstalled-sites/
// is read as the site published it, and a package's folder under src/packages/ is put together from the `packet` its `packet.ts` exports (its pages, the page
// scripts bundled from their sources, the files read as they are, and the manifest). Each is checked against the ids and hash its list records or computes (src/main/preinstalled/snapshot.ts)
// and written to its own folder of the packet store beside the main build (out/main/packets/<store>/); electron.vite.config.ts embeds only each folder's name,
// bundle hash, declared namespaces, look (its names and the digests of its marks), declarations and `package` block in the main build. A build whose files differ from the list, a package whose manifest is not `orivon.<name>`, or an output folder that does not
// hold what was hashed fails.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { runInThisContext } from 'node:vm'
import { build } from 'vite'
import type { Plugin } from 'vite'
import { MANIFEST_PATH } from '../../../src/broker/policy/canonical-path.js'
import { PREINSTALLED_PACKETS } from '../../../src/packages/preinstalled.js'
import { PREINSTALLED_SITES } from '../../../src/main/preinstalled/sites.js'
import type { PreinstalledSite } from '../../../src/main/preinstalled/sites.js'
import { checkSnapshot } from '../../../src/main/preinstalled/snapshot.js'
import { originOf } from '../../../src/main/integrations/install-entry-points.js'
import { factsOf } from '../../../src/main/preinstalled/facts.js'
import type { PacketFacts } from '../../../src/main/preinstalled/facts.js'
import { lookOf } from '../../../src/main/preinstalled/look.js'
import type { PacketLook } from '../../../src/main/preinstalled/look.js'
import { declaredNamespaces } from '../../../src/main/preinstalled/namespaces.js'
import { PACKETS_DIR, readPacketFolder, siteStore } from '../../../src/main/preinstalled/store.js'
import type { EmbeddedPacket } from '../../../src/main/preinstalled/store.js'
import { listedFiles } from '../../../src/main/shipped-bundle/listed-files.js'
import type { PacketContent, PacketListing } from '../../../src/main/shipped-bundle/packet.js'
import { SHIPPED_INTEGRATIONS_DIR, embedPayload, shippedRecord } from './embed-bundle-plugin.js'
import { buildDataPlugin } from './agent-build-data.js'
import { heliosClockProblem } from './helios-chunk.js'
import { pageScript } from './page-script.js'

/** Where the vendored sites are, relative to the repository root. */
export const PREINSTALLED_SITES_DIR = 'resources/preinstalled-sites'

/** Where the packages are, relative to the repository root. */
export const PACKAGES_DIR = 'src/packages'

/** What the carrying file is built from, relative to the repository root: the two lists, the vendored folders, and the folder of each listed package. */
export const preinstalledSources = (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): string[] =>
  ['src/main/preinstalled/sites.ts', 'src/packages/preinstalled.ts', PREINSTALLED_SITES_DIR, ...packets.map((packet) => `${PACKAGES_DIR}/${packet.name}`)]

/** One site's files as the packet store holds them. */
export interface BuiltPacket {
  /** The site's folder in the packet store. */
  readonly store: string
  /** The site as the list records it; for a package, with the bundle hash computed from its files. */
  readonly site: PreinstalledSite
  /** The files the browser serves, by canonical path: the files the manifest lists and the site's hash tree when it published one. */
  readonly files: ReadonlyMap<string, Uint8Array>
  /** The namespaces its name-resolution integrations declare, read from the checked manifest: the main build carries them, so they are closed to the router whatever the files are at run time. */
  readonly namespaces: readonly string[]
  /** Its names and the digests of its marks, read from the checked manifest and files: the main build carries them, so the look holds the packet whatever its files are at run time. */
  readonly look: PacketLook
  /** The declarations of the integrations its listing names and its `package` block, read from the checked manifest: the main build carries them, so a start reads no file of the packet for them. */
  readonly facts: PacketFacts
}

function filesUnder (folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

/** The files of `site`'s folder by canonical path (a leading slash, forward slashes). */
export function folderFiles (root: string, site: PreinstalledSite): ReadonlyMap<string, Uint8Array> {
  const folder = join(root, PREINSTALLED_SITES_DIR, site.folder)
  return new Map(filesUnder(folder).map((path) => [`/${relative(folder, path).split(sep).join('/')}`, new Uint8Array(readFileSync(path))]))
}

/**
 * A vendored site's folder, checked against what its list records. Throws, which fails the build, for a folder that is not that, and for one whose manifest cannot be read: the build never
 * embeds an empty look or no namespaces for a site it could not read.
 */
async function builtSite (root: string, site: PreinstalledSite): Promise<BuiltPacket> {
  const files = await checkSnapshot(site, folderFiles(root, site))
  const origin = originOf(site)
  const read = await listedFiles(origin, files)
  // Never embed no namespaces or no look for a manifest that cannot be read: the build would then close none of them to the router, so a name resolver the site adds would be asked of DNS meanwhile.
  if (!read.ok) throw new Error(`${site.folder}: ${read.reason}`)
  return { store: siteStore(site.folder), site, files, namespaces: declaredNamespaces(read.manifest.integrations ?? [], site.ids), look: lookOf(origin, read.manifest, read.listed), facts: factsOf(read.manifest, site.ids) }
}

/**
 * A package's files from its content: the pages, the scripts as the build bundled them (`scripts`, by canonical path) and the manifest that lists them, hashed
 * as a bundle. Throws unless the manifest is `orivon.<name>`, declares every listed id and lists every file the package provides.
 */
export async function assemblePacket (listing: PacketListing, content: PacketContent, scripts: Readonly<Record<string, string>>, files: Readonly<Record<string, Uint8Array>> = {}): Promise<BuiltPacket> {
  const provided = [...Object.entries(content.pages), ...Object.entries(scripts), ...Object.entries(files)]
  const paths = provided.map(([path]) => path)
  const bad = paths.find((path) => !path.startsWith('/') || path === MANIFEST_PATH)
  if (bad !== undefined) throw new Error(`${listing.name}: ${bad} is not a path the package may provide (a leading slash, and not the manifest, which the package states)`)
  if (new Set(paths).size !== paths.length) throw new Error(`${listing.name}: two of its pages, scripts and files have the same path`)
  const encoder = new TextEncoder()
  const bytes = (value: string | Uint8Array): Uint8Array => typeof value === 'string' ? encoder.encode(value) : value
  const held = new Map<string, Uint8Array>(provided.map(([path, value]) => [path, bytes(value)]))
  held.set(MANIFEST_PATH, bytes(content.manifest(paths.map((path) => path.slice(1)))))
  const origin = originOf(listing)
  const read = await listedFiles(origin, held)
  if (!read.ok) throw new Error(`${listing.name}: ${read.reason}`)
  if (read.manifest.id !== `orivon.${listing.name}`) throw new Error(`${listing.name}: the manifest's id is ${read.manifest.id}, not orivon.${listing.name}`)
  const site: PreinstalledSite = { address: listing.address, folder: listing.name, ids: listing.ids, bundleHash: read.bundleHash, publisher: listing.publisher }
  const carried = await checkSnapshot(site, held)
  const left = [...held.keys()].filter((path) => !carried.has(path))
  if (left.length > 0) throw new Error(`${listing.name}: the manifest lists none of ${left.join(', ')}`)
  return { store: listing.name, site, files: carried, namespaces: declaredNamespaces(read.manifest.integrations ?? [], listing.ids), look: lookOf(origin, read.manifest, read.listed), facts: factsOf(read.manifest, listing.ids) }
}

/** What `<packagesDir>/<name>/packet.ts` exports as `packet`, bundled and run by the build: the package's own code, read without its Electron-tied parts. */
export async function packetContent (root: string, packagesDir: string, name: string): Promise<PacketContent> {
  const entry = resolve(root, packagesDir, name, 'packet.ts')
  const result = await build({
    configFile: false,
    root,
    logLevel: 'warn',
    build: { write: false, minify: false, target: 'node22', lib: { entry, formats: ['cjs'], fileName: () => 'packet.cjs' } }
  })
  const [chunk, ...rest] = [result].flat().flatMap((out) => 'output' in out ? out.output : []).filter((output) => output.type === 'chunk')
  if (chunk === undefined || rest.length > 0) throw new Error(`${name}: bundling ${entry} did not produce one file`)
  const module: { exports: { packet?: PacketContent } } = { exports: {} }
  const run = runInThisContext(`(function (module, exports) {${chunk.code}\n})`, { filename: entry }) as (module: unknown, exports: unknown) => void
  run(module, module.exports)
  const { packet } = module.exports
  if (packet === undefined) throw new Error(`${name}: ${entry} exports no packet`)
  return packet
}

/** The files `content` names by repository path, as they are. A file that is not there fails the build and names what makes it. */
function filesOf (root: string, listing: PacketListing, content: PacketContent): Readonly<Record<string, Uint8Array>> {
  return Object.fromEntries(Object.entries(content.files ?? {}).map(([path, source]) => {
    try {
      return [path, new Uint8Array(readFileSync(resolve(root, source)))] as const
    } catch (error) {
      throw new Error(`${listing.name}: ${source} cannot be read (${error instanceof Error ? error.message : String(error)}); node scripts/build/fetch-bundled-extensions.mjs and node scripts/build/fetch-local-nodes.mjs fetch the files a package carries that the repository does not hold`)
    }
  }))
}

async function builtPacket (root: string, packagesDir: string, listing: PacketListing): Promise<BuiltPacket> {
  const content = await packetContent(root, packagesDir, listing.name)
  const scripts = Object.fromEntries(await Promise.all(Object.entries(content.scripts).map(async ([path, source]) => [path, await pageScript(root, source, 'orivonPacket', [buildDataPlugin(root)])] as const)))
  const problem = heliosClockProblem(Object.entries(scripts).map(([path, code]) => ({ url: `${originOf(listing)}${path}`, code })), listing.name === 'helios' ? 1 : undefined)
  if (problem !== undefined) throw new Error(`${listing.name}: ${problem}`)
  return await assemblePacket(listing, content, scripts, filesOf(root, listing, content))
}

export interface PreinstalledLists {
  readonly packets?: readonly PacketListing[]
  readonly sites?: readonly PreinstalledSite[]
  /** The folder of the packages, relative to `root`. */
  readonly packagesDir?: string
}

/** Every packet and vendored site this build pre-installs, made. Throws, which fails the build, for any that is not what its list records. */
export async function builtPackets (root: string, { packets = PREINSTALLED_PACKETS, sites = PREINSTALLED_SITES, packagesDir = PACKAGES_DIR }: PreinstalledLists = {}): Promise<readonly BuiltPacket[]> {
  const built: BuiltPacket[] = []
  for (const listing of packets) built.push(await builtPacket(root, packagesDir, listing))
  for (const site of sites) built.push(await builtSite(root, site))
  const stores = built.map((each) => each.store)
  const twice = stores.find((store, index) => stores.indexOf(store) !== index)
  if (twice !== undefined) throw new Error(`${twice} is the folder of two sites in the packet store`)
  return built
}

/** What the main build carries of `built`: each folder's name, bundle hash, declared namespaces, look, declarations and `package` block, never a file. */
export const carriedPackets = (built: readonly BuiltPacket[]): readonly EmbeddedPacket[] => built.map(({ store, site, namespaces, look, facts }) => ({ store, bundleHash: site.bundleHash, namespaces, look, ...facts }))

/** For each integration a site adds, the id a provider is asked about it under, written beside the build as a shipped integration's is. */
export function preinstalledRecords (built: readonly BuiltPacket[]): readonly { readonly fileName: string, readonly source: string }[] {
  return built.flatMap(({ site }) => site.ids.map((id) => {
    const name = `preinstalled-${site.folder}-${id}`
    return { fileName: `${SHIPPED_INTEGRATIONS_DIR}/${name}.json`, source: `${JSON.stringify(shippedRecord(name, id, { origin: originOf(site), bundleHash: site.bundleHash }), null, 2)}\n` }
  }))
}

/** What the build writes beside the main build for `built`: each site's files in its folder of the packet store, and the records. */
export const preinstalledFiles = (built: readonly BuiltPacket[]): readonly { readonly fileName: string, readonly source: string | Uint8Array }[] => [
  ...built.flatMap(({ store, files }) => [...files].map(([path, bytes]) => ({ fileName: `${PACKETS_DIR}/${store}${path}`, source: bytes }))),
  ...preinstalledRecords(built)
]

/** Throws unless each site's folder in the output at `outDir` is the files that were hashed: none missing, none changed, none the manifest does not list. */
export async function checkWritten (outDir: string, built: readonly BuiltPacket[]): Promise<void> {
  for (const { store, site, files } of built) {
    const written = await readPacketFolder(join(outDir, PACKETS_DIR, store)).catch((error: unknown) => { throw new Error(`${store}: the build wrote no files: ${String(error)}`) })
    const kept = await checkSnapshot(site, written)
    const gone = [...files.keys()].filter((path) => !kept.has(path))
    if (gone.length > 0) throw new Error(`${store}: the build wrote no ${gone.join(', ')}`)
  }
}

/** The plugin that makes the sites' files, writes them beside the main build and carries their names and hashes in the one file that holds them. */
export function embedPreinstalled (root: string, lists: PreinstalledLists = {}): Plugin {
  return embedPayload(root, {
    name: 'preinstalled-sites',
    placeholder: '__ORIVON_PREINSTALLED_SITES__',
    file: 'src/main/preinstalled/embedded.ts',
    sources: preinstalledSources(lists.packets),
    make: async (dir) => await builtPackets(dir, lists),
    carried: carriedPackets,
    emit: preinstalledFiles,
    written: checkWritten
  })
}
