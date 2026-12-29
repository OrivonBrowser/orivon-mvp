// Whether a site keeps anything in this browser, read from its own storage the way a copy of it is (`storage-document.ts`) -- I/O, unlike
// `storage-kept.ts`, whose function runs in the document. The cookies are asked of the session, which sees the ones a script cannot.
import { openStorageDocument } from './storage-document.js'
import { storageKeptSource } from './storage-kept.js'
import { storageSessionFor } from './storage-session.js'

/** Whether the storage of `origin`, in the session its tab runs in, holds a cookie, a local storage key, a database or a cache. Rejects when it cannot be read. */
export async function siteKeepsData (origin: string): Promise<boolean> {
  const target = await storageSessionFor(origin)
  if ((await target.cookies.get({ url: origin })).length > 0) return true
  const document = await openStorageDocument(target, origin)
  try {
    return await document.run(storageKeptSource()) === true
  } finally {
    document.close()
  }
}
