// The files in the verifier's directory that hold kept Swarm chunks. One database per salt: its name carries
// the first 16 hex of sha256(salt), so a replaced salt leaves files that nothing opens and anything can find.

import { createHash } from 'node:crypto'
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** A database and the files SQLite keeps beside it. */
const SIDE_FILES = ['', '-wal', '-shm', '-journal'] as const
const NAME = new RegExp(`^swarm-chunks-([0-9a-f]{16})\\.db(?:${SIDE_FILES.slice(1).join('|')})?$`)

/** The id a salt's database is named by: 64 bits of sha256(salt), which name nothing a person visited. */
export function swarmChunkId (saltHex: string): string {
  return createHash('sha256').update(Buffer.from(saltHex, 'hex')).digest('hex').slice(0, 16)
}

/** The database file of `saltHex`. */
export function swarmChunkFile (saltHex: string): string {
  return `swarm-chunks-${swarmChunkId(saltHex)}.db`
}

/** The database file of `saltHex` and each file beside it. */
export function swarmChunkFileSet (saltHex: string): string[] {
  return SIDE_FILES.map((suffix) => `${swarmChunkFile(saltHex)}${suffix}`)
}

/** Of `names`, the files that hold kept chunks (a database and its side files), other than those of `exceptSalt`'s database. */
export function swarmChunkFilesIn (names: readonly string[], exceptSalt?: string): string[] {
  const kept = exceptSalt === undefined ? undefined : swarmChunkId(exceptSalt)
  return names.filter((name) => {
    const id = NAME.exec(name)?.[1]
    return id !== undefined && id !== kept
  })
}

/** Deletes the files of every other salt in `dir`: no one asks for them now. Main deletes them when data is cleared, and one it could not delete goes at the next start of the host. */
export function removeOtherChunkFiles (dir: string, salt: string): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of swarmChunkFilesIn(names, salt)) {
    try { rmSync(join(dir, name), { force: true }) } catch { /* a locked file goes at the next start */ }
  }
}
