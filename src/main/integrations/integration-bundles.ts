// The offering site's verified bundle, pinned for the integrations it offers: one bundle for each offering origin, in a
// store of its own (`integrations/bundles/<originHash>/`), through the loader's own fetch, verify and pin. It is never the
// site's `apps/<hash>` pin, so the site's own update and its Delete of that pin neither move nor break it.
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { originHash } from '../../broker/grants/origin-hash.js'
import { parsePinRecord } from '../../broker/policy/pin.js'
import { createLoader } from '../../loader/index.js'
import type { CreateLoaderOptions, FirstBundle, FirstManifestApp, Loader, LoaderStorage } from '../../loader/index.js'
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { bundlesRoot } from './bundle-folder.js'

/** A bundle fetched and verified against its tree, held in staging until it is pinned or discarded. */
export type FetchedBundle = Extract<FirstBundle, { readonly ok: true }>

export type PinResult =
  | { readonly ok: true, readonly bundleHash: string }
  | { readonly ok: false, readonly reason: string }

export interface IntegrationBundles {
  /** The hash of the bundle pinned for the origin's integrations; undefined when none is, or its record cannot be read. */
  pinnedHash: (origin: string) => Promise<string | undefined>
  /** Downloads and verifies the bundle `read` described, from the same root, into staging. Nothing is pinned or served. */
  stage: (read: FirstManifestApp, hintedUrl: string, signal?: AbortSignal) => Promise<FirstBundle>
  /** Whether a fetched bundle holds a file at the path a declaration writes. */
  hasFetched: (bundle: FetchedBundle, declaredPath: string) => boolean
  /** A file of a fetched bundle, by the path a declaration writes; undefined when the bundle has none there or it is over `maxBytes`. */
  readFetched: (bundle: FetchedBundle, declaredPath: string, maxBytes: number) => Promise<Uint8Array | undefined>
  /** Pins a fetched bundle, replacing the origin's. */
  pin: (bundle: FetchedBundle) => Promise<PinResult>
  /** The storage the pinned bundle is read from by whatever runs an integration. Its files are the integrations', never the site's. */
  bundleStorageFor: (origin: string) => LoaderStorage
  /** A file of the pinned bundle; undefined when there is none. */
  readFile: (origin: string, declaredPath: string) => Promise<Uint8Array | undefined>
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
}

async function whole (storage: LoaderStorage, origin: string, id: string, maxBytes: number): Promise<Uint8Array | undefined> {
  const stream = await storage.readStaged(origin, id)
  if (stream === undefined || stream.byteLength > maxBytes) return undefined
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
  const storage = nodeLoaderStorageIn(root)
  // A loader of its own over the integrations' storage and no hook to serve what it pins: a pinned bundle is read by the
  // hosts of the integrations, and is never served as an app.
  const loader: Loader = createLoader({ fetch: options.fetch, resolve: options.resolve, now: options.now, storage })

  return {
    pinnedHash: async (origin) => parsePinRecord(await storage.readPin(origin))?.bundleHash,
    stage: async (read, hintedUrl, signal) => await loader.fetchForInstall(read, hintedUrl, signal),
    hasFetched: (bundle, declaredPath) => entryOf(bundle, declaredPath) !== undefined,
    readFetched: async (bundle, declaredPath, maxBytes) => {
      const entry = entryOf(bundle, declaredPath)
      return entry === undefined ? undefined : await whole(storage, bundle.canonicalOrigin, entry.staged, maxBytes)
    },
    pin: async (bundle) => {
      const installed = await loader.installFetched(bundle.canonicalOrigin, bundle.manifest, bundle.tree, bundle.entries, bundle.declaration, bundle.content)
      return installed.outcome === 'installed' ? { ok: true, bundleHash: installed.pin.bundleHash } : { ok: false, reason: installed.reason }
    },
    bundleStorageFor: () => storage,
    readFile: async (origin, declaredPath) => {
      const path = entryCanonicalPath(origin, declaredPath)
      return path === null ? undefined : await storage.readAsset(origin, path)
    },
    release: async (origin) => {
      await rm(join(root, originHash(origin)), { recursive: true, force: true })
    }
  }
}
