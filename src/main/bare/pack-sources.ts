// Where a worker pack's bytes come from. An installed app's pack is read from the bundle the loader pinned; a developer's
// page on a loopback address serves its own over HTTP, to this computer only.
import { isLoopbackHost } from '../../broker/policy/origin.js'
import type { LoaderStorage } from '../../loader/cache/storage.js'
import { canonicalOf } from './pack.js'
import type { PackSource } from './pack.js'

/** The pack in `folder` (bundle-relative, ending in `/`) of the installed app at `origin`. */
export function bundlePackSource (storage: Pick<LoaderStorage, 'readAsset'>, origin: string, folder: string): PackSource {
  return {
    read: async (path, maxBytes) => {
      const canonical = canonicalOf(`${folder}${path}`)
      if (canonical === undefined) return { ok: false, reason: 'its path is not one the bundle can hold' }
      const bytes = await storage.readAsset(origin, canonical)
      if (bytes === undefined) return { ok: false, reason: 'the app\'s files do not hold it' }
      if (bytes.byteLength > maxBytes) return { ok: false, reason: `it is longer than the ${String(maxBytes)} bytes expected` }
      return { ok: true, bytes }
    }
  }
}

/** One GET of `url`: the body, or null on any failure, a status that is not 2xx, or a body past `cap` bytes. Never throws. */
export type FetchCapped = (url: string, cap: number) => Promise<Uint8Array | null>

/** The pack in `folder` of the page at the loopback `origin`: whatever its dev server serves now, which Orivon never pins. */
export function loopbackPackSource (fetchCapped: FetchCapped, origin: string, folder: string): PackSource {
  let loopback = false
  try {
    const url = new URL(origin)
    loopback = (url.protocol === 'http:' || url.protocol === 'https:') && isLoopbackHost(url.hostname)
  } catch {
    // Not an address: nothing is read.
  }
  return {
    read: async (path, maxBytes) => {
      if (!loopback) return { ok: false, reason: 'the origin is not a loopback address' }
      const canonical = canonicalOf(`${folder}${path}`)
      if (canonical === undefined) return { ok: false, reason: 'its path is not one a page can serve' }
      const bytes = await fetchCapped(`${origin}${canonical}`, maxBytes)
      return bytes === null ? { ok: false, reason: `the dev server did not answer with it, or it is longer than the ${String(maxBytes)} bytes expected` } : { ok: true, bytes }
    }
  }
}
