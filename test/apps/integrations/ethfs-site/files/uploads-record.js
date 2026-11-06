// What this browser remembers of the uploads made from this page: which names, at which addresses, when. It is a convenience and
// not a source of truth: the chain is, and the Your uploads page checks every entry against it. Storage is injected and every
// read and write is guarded, because a private window or cleared site data can make it throw or come back empty.

export const RECORD_KEY = 'ethfs.uploads.v1'
const MAX_UPLOADS = 50
const MAX_FILES = 300
const POINTER = /^0x[0-9a-f]{40}$/

/**
 * @typedef {{ filename: string, pointer: string }} RecordedFile
 * @typedef {{ id: string, at: number, chainId: number, mode: 'file' | 'folder', prefix: string, files: RecordedFile[] }} RecordedUpload
 */

/** @param {unknown} value @returns {RecordedUpload | null} */
function checked (value) {
  if (typeof value !== 'object' || value === null) return null
  const v = /** @type {Record<string, unknown>} */ (value)
  if (typeof v.id !== 'string' || v.id === '' || typeof v.at !== 'number' || !Number.isFinite(v.at)) return null
  if (typeof v.chainId !== 'number' || !Number.isSafeInteger(v.chainId)) return null
  if (v.mode !== 'file' && v.mode !== 'folder') return null
  if (typeof v.prefix !== 'string' || v.prefix === '' || !Array.isArray(v.files) || v.files.length > MAX_FILES) return null
  /** @type {RecordedFile[]} */
  const files = []
  for (const file of v.files) {
    const f = /** @type {Record<string, unknown> | null} */ (file)
    if (typeof f !== 'object' || f === null || typeof f.filename !== 'string' || typeof f.pointer !== 'string' || !POINTER.test(f.pointer)) return null
    files.push({ filename: f.filename, pointer: f.pointer })
  }
  return { id: v.id, at: v.at, chainId: v.chainId, mode: v.mode, prefix: v.prefix, files }
}

/** @param {Pick<Storage, 'getItem'> | null} storage @returns {RecordedUpload[]}  newest first */
export function readRecord (storage) {
  try {
    const text = storage?.getItem(RECORD_KEY)
    if (typeof text !== 'string') return []
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) return []
    return parsed.map(checked).filter((entry) => entry !== null).slice(0, MAX_UPLOADS)
  } catch {
    return []
  }
}

/** @param {Pick<Storage, 'setItem'> | null} storage @param {RecordedUpload[]} entries @returns {boolean} */
function write (storage, entries) {
  try {
    storage?.setItem(RECORD_KEY, JSON.stringify(entries.slice(0, MAX_UPLOADS)))
    return storage !== null
  } catch {
    return false
  }
}

/** Adds an upload to the front, replacing one with the same id. @param {Pick<Storage, 'getItem' | 'setItem'> | null} storage @param {RecordedUpload} entry */
export function remember (storage, entry) {
  const valid = checked(entry)
  if (valid === null) return false
  return write(storage, [valid, ...readRecord(storage).filter((each) => each.id !== valid.id)])
}

/** @param {Pick<Storage, 'getItem' | 'setItem'> | null} storage @param {string} id */
export function forget (storage, id) {
  return write(storage, readRecord(storage).filter((each) => each.id !== id))
}

/** The storage the page may use, or null when the browser withholds it. @param {{ localStorage?: Storage }} [scope] */
export function storageOf (scope = globalThis) {
  try {
    return scope.localStorage ?? null
  } catch {
    return null
  }
}
