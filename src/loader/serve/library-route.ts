// A pinned site that declares a library serves the module at its declared path from the shared copy, when this computer
// holds one that has been shown intact, and from its own pinned file otherwise, which it then keeps for the next site. The
// two answers are the same bytes, and the shared copy is only used once the site's own file is shown to hash to the declared
// hash, so a site cannot declare a hash it does not ship to learn whether the copy is held. No request waits on the shared
// copy: it is found, kept and hashed in the background, once per module, so a held and an absent copy are answered in the same
// way and a page that loops on the module drives a fixed number of hashes for each handler, none for each fetch (see README.md's Design notes). A site that is not served from
// its pin (an online site) never reaches this file. Once the shared copy is used the site's pinned file is replaced by a link
// to it, so the module is on disk once (cache/library-link.ts).
import type { Manifest } from '../../contracts/index.js'
import type { LibraryRef } from '../../integrations/library-ref.js'
import { linkPinnedModule } from '../cache/library-link.js'
import type { LoaderStorage, OpenedAsset } from '../cache/storage.js'
import { libraryModules, sha256Of } from '../library-modules.js'
import type { LibrarySource } from '../library-modules.js'
import type { ServableFile } from './asset.js'

export type { LibrarySource } from '../library-modules.js'

/** What a handler knows of the shared copy of one module: found intact as the file with this identity, being looked for, or not to be had. */
type Verdict = { readonly state: 'checking' | 'none' } | { readonly state: 'intact', readonly identity: string }

export interface LibraryRoutes {
  /** The shared copy to serve for the pinned file at `canonicalPath`, or undefined to serve the site's own file. */
  servable: (canonicalPath: string) => Promise<ServableFile | undefined>
  /** The site's own file as answered, kept readable when the pinned file is replaced by a link to the shared copy while the response is open. */
  ownFile: (file: ServableFile) => ServableFile
}

/** `origin`'s library routes, or undefined when its manifest declares no library. */
export function createLibraryRoutes (storage: LoaderStorage, origin: string, manifest: Manifest, source: LibrarySource): LibraryRoutes | undefined {
  const modules = libraryModules(origin, manifest)
  if (modules.size === 0) return undefined
  /** Whether the site's own file for a module is the module its declaration names, found once for the life of the handler. */
  const ownCopy = new Map<string, Promise<boolean>>()
  /** Absent for a module until its first request. */
  const verdicts = new Map<string, Verdict>()
  const linked = new Set<string>()

  const ownCopyMatches = (path: string, ref: LibraryRef): Promise<boolean> => {
    const known = ownCopy.get(path)
    if (known !== undefined) return known
    const found = (async () => {
      const own = await storage.openAsset(origin, path)
      if (own === undefined) return false
      try {
        return await sha256Of(own) === ref.sha256
      } finally {
        await own.close()
      }
    })().catch(() => false)
    ownCopy.set(path, found)
    return found
  }

  const keepOwnCopy = async (path: string, ref: LibraryRef): Promise<void> => {
    const own = await storage.openAsset(origin, path)
    if (own === undefined) return
    try {
      const answer = await source.keep(ref, origin, { byteLength: own.byteLength, chunks: own.read(0, own.byteLength - 1) })
      if (!answer.ok) console.warn(`[libraries] ${ref.id}@${ref.version} was not kept: ${answer.reason ?? 'no reason given'}`)
    } finally {
      await own.close()
    }
  }

  /** The site's pinned file becomes a link to the shared copy; a link that cannot be made leaves the file as it is. */
  const linkOwnCopy = async (path: string, ref: LibraryRef): Promise<void> => {
    await linkPinnedModule(storage, source, origin, path, ref).catch((error: unknown) => { console.warn('[libraries] a pinned library was not linked to the shared copy:', error) })
  }

  /**
   * The identity of the copy held for `ref` when its bytes hash to the declared hash. A held copy that does not is marked unusable and left where it is, with its
   * entry, for the person to remove; one that cannot be read to its end is neither marked nor removed, since the failure may be the disk's and not the copy's.
   */
  const intactCopy = async (ref: LibraryRef): Promise<string | undefined> => {
    const shared = await source.open(ref.sha256).catch(() => undefined)
    if (shared === undefined) return undefined
    let hashed: string | undefined
    try {
      hashed = await sha256Of(shared)
    } catch {
      hashed = undefined
    } finally {
      await shared.close()
    }
    if (hashed === undefined) return undefined
    if (hashed !== ref.sha256) {
      await source.markUnusable(ref.sha256, shared.identity).catch(() => {})
      return undefined
    }
    return shared.identity
  }

  /** Looks for the shared copy, keeping the site's own file when none is held, and records what was found; no request waits for it. */
  const find = (path: string, ref: LibraryRef): void => {
    verdicts.set(path, { state: 'checking' })
    void (async () => {
      let identity = await intactCopy(ref)
      if (identity === undefined) {
        await keepOwnCopy(path, ref).catch((error: unknown) => { console.warn('[libraries] a library was not kept:', error) })
        identity = await intactCopy(ref)
      }
      if (identity === undefined) {
        verdicts.set(path, { state: 'none' })
        return
      }
      verdicts.set(path, { state: 'intact', identity })
      await source.noteUse(ref.sha256, origin).catch(() => {})
    })().catch(() => { verdicts.set(path, { state: 'none' }) })
  }

  return {
    ownFile: (file) => {
      const verdict = verdicts.get(file.canonicalPath)
      if (!modules.has(file.canonicalPath) || verdict !== undefined && verdict.state === 'none') return file
      return {
        ...file,
        reopen: async () => {
          const opened = await file.reopen()
          const settled = verdicts.get(file.canonicalPath)
          // The link replaced the pinned file with the shared copy, which was hashed to the same bytes the site's file was.
          if (opened === undefined || settled?.state !== 'intact' || opened.identity !== settled.identity) return opened
          return { ...opened, identity: file.identity }
        }
      }
    },
    servable: async (path) => {
      const ref = modules.get(path)
      if (ref === undefined || !await ownCopyMatches(path, ref)) return undefined
      const verdict = verdicts.get(path)
      if (verdict === undefined) find(path, ref)
      if (verdict?.state !== 'intact') return undefined
      const shared = await source.open(ref.sha256).catch(() => undefined)
      await shared?.close()
      if (shared === undefined || shared.identity !== verdict.identity) {
        if (verdicts.get(path) === verdict) find(path, ref)
        return undefined
      }
      if (!linked.has(path)) {
        linked.add(path)
        void linkOwnCopy(path, ref) // orivon:floating-ok -- linkOwnCopy catches its own failure
      }
      const { byteLength, identity } = shared
      // A body opens its file again for each chunk: a copy taken out of the store meanwhile is still the site's own linked file.
      return { canonicalPath: path, byteLength, identity, reopen: async () => await source.open(ref.sha256) ?? await storage.openAsset(origin, path) }
    }
  }
}
