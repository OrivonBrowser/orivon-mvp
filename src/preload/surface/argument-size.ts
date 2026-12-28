// How much a control call's arguments make the browser's own process receive: its UI thread reads the whole message
// before any check there runs, so an oversized one is refused here, in the page's own process.

/** Above the largest argument a method other than a file write takes (an embed script of 4 Mi characters). */
export const MAX_ARGUMENT_SIZE = 16 * 1024 * 1024

/** The calls whose `data` is a file's content, which an app writes at any size. */
const FILE_DATA_METHODS: ReadonlySet<string> = new Set(['fs.writeFile', 'fs.write', 'fs.dirWriteFile'])

/** What an entry of an object or a list weighs beside its value, so that a huge list of small values counts too. */
const ENTRY_SIZE = 8

/** Characters and bytes (of the whole buffer behind a view, which is what crosses), stopping once past `limit`. */
export function argumentTooLarge (method: string, payload: unknown, limit: number = MAX_ARGUMENT_SIZE): boolean {
  let size = 0
  const seen = new Set<object>()
  const waiting: unknown[] = [payload]
  if (FILE_DATA_METHODS.has(method) && typeof payload === 'object' && payload !== null) {
    waiting[0] = { ...payload, data: undefined }
  }
  while (waiting.length > 0 && size <= limit) {
    const value = waiting.pop()
    if (typeof value === 'string') size += value.length
    else if (typeof value !== 'object' || value === null || seen.has(value)) continue
    else {
      seen.add(value)
      if (ArrayBuffer.isView(value)) size += value.buffer.byteLength
      else if (value instanceof ArrayBuffer) size += value.byteLength
      else {
        for (const key in value) {
          size += ENTRY_SIZE + key.length
          if (size > limit) break
          waiting.push((value as Record<string, unknown>)[key])
        }
      }
    }
  }
  return size > limit
}
