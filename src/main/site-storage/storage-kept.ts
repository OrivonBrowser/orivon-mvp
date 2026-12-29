// Whether the origin of the document this runs in keeps anything in this browser: a cookie, a local storage key, an IndexedDB database or a
// cache. It runs inside the hidden document of `storage-document.ts`, which has no module system, so it is sent as its own source and
// reads only web globals (README.md's Design notes). An origin it cannot read is reported as keeping data, since nothing says it does not.

export async function storageKept (): Promise<boolean> {
  try {
    if (localStorage.length > 0 || document.cookie !== '') return true
    if (typeof indexedDB.databases === 'function' && (await indexedDB.databases()).length > 0) return true
    if (typeof caches !== 'undefined' && (await caches.keys()).length > 0) return true
    return false
  } catch {
    return true
  }
}

/** A script that answers `storageKept()` in a document. */
export function storageKeptSource (): string {
  return `(${storageKept.toString()})()`
}
