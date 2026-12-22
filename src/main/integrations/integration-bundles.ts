// The offering site's verified bundle, pinned for the integrations it offers: one bundle for each offering origin, in a
// store of its own (`integrations/bundles/<originHash>/`), through the loader's own fetch, verify and pin. It is never the
// site's `apps/<hash>` pin, so the site's own update and its Delete of that pin neither move nor break it. Pinning a newer
// bundle keeps the tree it replaces for as long as a record names it (`bundle-retention.ts`), so an update that fails after
// the pin can put the old files back, and prunes a kept tree once none does.
import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { originHash } from '../../broker/grants/origin-hash.js'
import { parsePinRecord } from '../../broker/policy/pin.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { createLoader } from '../../loader/index.js'
import type { CreateLoaderOptions, FirstBundle, FirstManifestApp, Loader, LoaderStorage } from '../../loader/index.js'
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { whenPinFormatSettled } from '../../loader/cache/pin-format.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { bundlesRoot } from './bundle-folder.js'
import { dropUnwanted, keptHashes, mendShelved, shelve, unshelve } from './bundle-retention.js'

/** A bundle fetched and verified against its tree, held in staging until it is pinned or discarded. */
export type FetchedBundle = Extract<FirstBundle, { readonly ok: true }>

export type PinResult =
  | { readonly ok: true, readonly bundleHash: string }
  | { readonly ok: false, readonly reason: string }

export interface IntegrationBundles {
  /** The hash of the bundle pinned for the origin's integrations; undefined when none is, or its record cannot be read. */
  pinnedHash: (origin: string) => Promise<string | undefined>
  /** Whether the origin has a folder in this store, whatever it holds: a pin that cannot be read does not make the files nobody's. */
  holdsFiles: (origin: string) => Promise<boolean>
  /** Downloads and verifies the bundle `read` described, from the same root, into staging. Nothing is pinned or served. */
  stage: (read: FirstManifestApp, hintedUrl: string, signal?: AbortSignal) => Promise<FirstBundle>
  /** Whether a fetched bundle holds a file at the path a declaration writes. */
  hasFetched: (bundle: FetchedBundle, declaredPath: string) => boolean
  /** A file of a fetched bundle, by the path a declaration writes; undefined when the bundle has none there or it is over `maxBytes`. */
  readFetched: (bundle: FetchedBundle, declaredPath: string, maxBytes: number) => Promise<Uint8Array | undefined>
  /** Pins a fetched bundle, replacing the origin's. The tree it replaces stays on disk while a record names its hash, and is dropped otherwise. */
  pin: (bundle: FetchedBundle) => Promise<PinResult>
  /** Pins the tree kept under `hash` again, in place of the pinned one. False when none is kept. */
  restore: (origin: string, hash: string) => Promise<boolean>
  /** Drops every kept tree of the origin that no record names. */
  prune: (origin: string) => Promise<void>
  /** At the start: puts back the kept tree the records name when another is pinned (a move that was cut short), then prunes, unless `prune` is false (the caller then calls `prune` itself). */
  settle: (origin: string, options?: { readonly prune?: boolean }) => Promise<void>
  /** The storage the pinned bundle is read from by whatever runs an integration. Its files are the integrations', never the site's. */
  bundleStorageFor: (origin: string) => LoaderStorage
  /** A file of the pinned bundle; undefined when there is none, or it is over `maxBytes` when that is given (then it is never read whole). */
  readFile: (origin: string, declaredPath: string, maxBytes?: number) => Promise<Uint8Array | undefined>
  /** Removes the origin's pinned bundle and what was staged for it. */
  release: (origin: string) => Promise<void>
}

export interface IntegrationBundlesOptions {
  /** The profile folder. */
  readonly userData: string
  /** The folder the bundles are kept in, one folder for each site; the profile's `integrations/bundles/` when absent. A store of another kind (the sites' own integrations, run for a visit) keeps its own. */
  readonly root?: string
  /** The effects the loader reaches the site through: the ones the browser's own loader uses. */
  readonly fetch: CreateLoaderOptions['fetch']
  readonly resolve: CreateLoaderOptions['resolve']
  readonly now: () => number
  /** The hashes of the bundles the records name now. Read at each pin and prune, never kept. */
  readonly named: () => ReadonlySet<string>
  /** Where a line the bundles say goes (a site's address is in it): the console's warnings when absent. A part that serves a private session gives the sink that hides the site. */
  readonly log?: (message: string) => void
}

/** The hashes of the bundles the records name, those this build cannot read included: what `IntegrationBundlesOptions.named` is made of. */
export function bundlesNamedBy (grants: { readonly list: () => readonly IntegrationGrant[], readonly unreadBundles?: () => ReadonlySet<string> }): ReadonlySet<string> {
  return new Set([...grants.list().flatMap((grant) => grant.bundleHash === undefined ? [] : [grant.bundleHash]), ...grants.unreadBundles?.() ?? []])
}

type Stream = Awaited<ReturnType<LoaderStorage['readAssetStream']>>

/** Closes a stream nobody will read, so its file does not stay open and a late failure to open it is not left unheard. */
function drop (chunks: unknown): void {
  const stream = chunks as { on?: (event: string, listener: () => void) => unknown, destroy?: () => unknown }
  stream.on?.('error', () => {})
  stream.destroy?.()
}

async function whole (stream: Stream, maxBytes: number): Promise<Uint8Array | undefined> {
  if (stream === undefined) return undefined
  if (stream.byteLength > maxBytes) {
    drop(stream.chunks)
    return undefined
  }
  const bytes = new Uint8Array(stream.byteLength)
  let at = 0
  for await (const chunk of stream.chunks) {
    if (at + chunk.byteLength > bytes.byteLength) return undefined
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return at === bytes.byteLength ? bytes : undefined
}

function entryOf (bundle: FetchedBundle, declaredPath: string): FetchedBundle['entries'][number] | undefined {
  const path = entryCanonicalPath(bundle.canonicalOrigin, declaredPath)
  return path === null ? undefined : bundle.entries.find((candidate) => candidate.path === path)
}

export function createIntegrationBundles (options: IntegrationBundlesOptions): IntegrationBundles {
  const root = options.root ?? bundlesRoot(options.userData)
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const storage = nodeLoaderStorageIn(root)
  // The kept trees sit beside the pin, so they follow the store's root: a store with a root of its own never reaches the profile's.
  const folderOf = (origin: string): string => join(root, originHash(origin))
  // A loader of its own over the integrations' storage and no hook to serve what it pins: a pinned bundle is read by the
  // hosts of the integrations, and is never served as an app.
  const loader: Loader = createLoader({ fetch: options.fetch, resolve: options.resolve, now: options.now, storage })
  const pinnedHash = async (origin: string): Promise<string | undefined> => parsePinRecord(await storage.readPin(origin))?.bundleHash
  // What moves, keeps or removes a tree waits while the one-time rewrite of the stored pins runs over this folder, which renames the pin of a tree and the pin of each kept one.
  const settled = async (): Promise<void> => { await whenPinFormatSettled(root) }
  const prune = async (origin: string): Promise<void> => {
    await settled()
    const named = options.named()
    await dropUnwanted(folderOf(origin), (hash) => named.has(hash))
  }

  return {
    pinnedHash,
    holdsFiles: async (origin) => {
      try {
        await stat(folderOf(origin))
        return true
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ENOENT'
      }
    },
    stage: async (read, hintedUrl, signal) => await loader.fetchForInstall(read, hintedUrl, signal),
    hasFetched: (bundle, declaredPath) => entryOf(bundle, declaredPath) !== undefined,
    readFetched: async (bundle, declaredPath, maxBytes) => {
      const entry = entryOf(bundle, declaredPath)
      return entry === undefined ? undefined : await whole(await storage.readStaged(bundle.canonicalOrigin, entry.staged), maxBytes)
    },
    pin: async (bundle) => {
      await settled()
      const { canonicalOrigin: origin } = bundle
      const folder = folderOf(origin)
      const replaced = await pinnedHash(origin)
      // A record that names the tree about to be replaced is a record that must find it again; the new files then go into an empty code folder.
      const toKeep = replaced !== undefined && replaced !== bundle.tree.root && options.named().has(replaced) ? replaced : undefined
      let keeping = false
      try {
        keeping = toKeep !== undefined && await shelve(folder, toKeep)
        const installed = await loader.installFetched(origin, bundle.manifest, bundle.tree, bundle.entries, bundle.declaration, bundle.content)
        if (installed.outcome !== 'installed') {
          if (keeping && replaced !== undefined) await unshelve(folder, replaced)
          return { ok: false, reason: installed.reason }
        }
        await prune(origin).catch((error: unknown) => { log(`[integrations] the earlier files of ${origin} were not cleared: ${String(error)}`) })
        return { ok: true, bundleHash: installed.pin.bundleHash }
      } catch (error) {
        if (toKeep !== undefined) await (keeping ? unshelve(folder, toKeep) : mendShelved(folder, toKeep)).catch(() => false)
        throw error
      }
    },
    restore: async (origin, hash) => {
      await settled()
      const restored = await unshelve(folderOf(origin), hash)
      await prune(origin)
      return restored
    },
    prune,
    settle: async (origin, { prune: andPrune = true } = {}) => {
      await settled()
      const named = options.named()
      const current = await pinnedHash(origin)
      if (current !== undefined) await mendShelved(folderOf(origin), current)
      if (current === undefined || !named.has(current)) {
        const held = (await keptHashes(folderOf(origin))).find((hash) => named.has(hash))
        if (held !== undefined) await unshelve(folderOf(origin), held)
      }
      if (andPrune) await prune(origin)
    },
    bundleStorageFor: () => storage,
    readFile: async (origin, declaredPath, maxBytes) => {
      const path = entryCanonicalPath(origin, declaredPath)
      if (path === null) return undefined
      return maxBytes === undefined ? await storage.readAsset(origin, path) : await whole(await storage.readAssetStream(origin, path), maxBytes)
    },
    release: async (origin) => {
      await settled()
      await rm(folderOf(origin), { recursive: true, force: true })
    }
  }
}
