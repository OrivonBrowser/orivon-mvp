// How a failure of the Swarm chunk file is told apart and worded, without the paths or text an error may carry.

/** SQLite's primary result codes for a file that is not, or is no longer, a sound database (SQLITE_CORRUPT, SQLITE_NOTADB). */
const DAMAGED = [11, 26]

/** Why an operation failed, without the paths or text an error may carry. */
export function reasonOf (error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { errstr, code } = error as { errstr?: unknown, code?: unknown }
    if (typeof errstr === 'string') return errstr
    if (typeof code === 'string') return code
  }
  return 'unknown error'
}

/** Whether `error` says the file is damaged, as against busy, full, unreadable or anything else a retry or a person could mend. */
export function isDamage (error: unknown): boolean {
  const code = (error as { errcode?: unknown } | null)?.errcode
  return typeof code === 'number' && DAMAGED.includes(code & 0xff)
}
