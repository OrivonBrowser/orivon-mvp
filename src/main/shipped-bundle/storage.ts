// The files of a shipped integration as a read-only `LoaderStorage`, so the host session serves them through the loader's own path: the pin is
// read back and the whole tree re-verified against it before a byte is served, exactly as for an installed integration. Nothing can
// be written into it, and an origin other than the integration's has nothing in it.
import type { AssetStream, LoaderStorage, OpenedAsset } from '../../loader/cache/storage.js'
import type { EmbeddedBundle } from './assemble.js'

const CHUNK = 64 * 1024
const READ_ONLY = 'the files of a shipped integration are read-only'

function streamOf (bytes: Uint8Array): AssetStream {
  return {
    byteLength: bytes.length,
    chunks: (async function * () {
      for (let offset = 0; offset < bytes.length; offset += CHUNK) yield bytes.subarray(offset, offset + CHUNK)
    })()
  }
}

function openedOf (bytes: Uint8Array, identity: string): OpenedAsset {
  return {
    byteLength: bytes.length,
    identity,
    read: async function * (start: number, end: number) {
      for (let offset = start; offset <= end; offset += CHUNK) yield bytes.subarray(offset, Math.min(offset + CHUNK, end + 1))
    },
    close: async () => {}
  }
}

const refuse = async (): Promise<never> => await Promise.reject(new Error(READ_ONLY))

export function embeddedStorage (bundle: EmbeddedBundle): LoaderStorage {
  const encoder = new TextEncoder()
  const assets = new Map(Object.entries(bundle.files).map(([path, text]) => [path, encoder.encode(text)]))
  const own = (origin: string): boolean => origin === bundle.origin
  const bytesOf = (origin: string, path: string): Uint8Array | undefined => own(origin) ? assets.get(path) : undefined
  return {
    readPin: async (origin) => own(origin) ? bundle.pin : undefined,
    listPinnedOrigins: async () => [bundle.origin],
    listPinned: async () => [bundle.pin],
    readAsset: async (origin, path) => bytesOf(origin, path),
    readAssetStream: async (origin, path) => {
      const bytes = bytesOf(origin, path)
      return bytes === undefined ? undefined : streamOf(bytes)
    },
    openAsset: async (origin, path) => {
      const bytes = bytesOf(origin, path)
      return bytes === undefined ? undefined : openedOf(bytes, `embedded:${bundle.bundleHash}:${path}`)
    },
    readUpdateCheck: async () => undefined,
    readUpdateOffer: async () => undefined,
    readPending: async () => undefined,
    listPendingOrigins: async () => [],
    readDdoc: async () => undefined,
    // The whole tree is verified at every use of a shipped integration, so no start is ever owed a check and there is never a mark to read.
    readFullCheckMark: async () => false,
    readStaged: async () => undefined,
    writePin: refuse,
    writeAsset: refuse,
    pruneAssets: refuse,
    beginStaging: refuse,
    openStaged: refuse,
    commitStaged: refuse,
    clearStaging: refuse,
    sweepStaging: refuse,
    writeUpdateCheck: refuse,
    writeUpdateOffer: refuse,
    writePending: refuse,
    writeDdoc: refuse,
    // Clearing the mark that cannot exist is already done; leaving one is a write like the others.
    writeFullCheckMark: async (_origin, marked) => { if (marked) await refuse() }
  }
}
