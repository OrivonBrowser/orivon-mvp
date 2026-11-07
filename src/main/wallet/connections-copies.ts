// The copies kept beside the connections file: the one a set-aside makes, and the ones that name the copies already there. `./connections.ts` decides when.
import { readdirSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { MAX_FILE_BYTES, copyBeside, copyNamesBeside } from '../integrations/stored-file.js'

const MAX_LISTED = 10
/** What a copy a set-aside makes is called: the prefix, the time, a number when that name stood, and the ending. */
const SET_ASIDE_PREFIX = 'connections.set-aside-'
const SET_ASIDE_ENDING = '.json'
/** The most a set-aside copies: far past what is written or read, since the file the person sets aside may be one a start refused for its size, but not so large that reading it twice would starve the browser. */
const MAX_SET_ASIDE_BYTES = 16 * MAX_FILE_BYTES
/** The copies a set-aside makes, by the time in the name and then the number; and the ones made when a file was found not to be read, by the number in the name (none for the first). */
const SET_ASIDE_COPY = /^connections\.set-aside-(\d+)(?:-(\d+))?\.json$/

/** The last ten of `names`, a kind of copy, oldest first by the time or number `order` finds in the name and then the number after it; a name it does not fit (a copy of the person's, under a name the copier counts) goes first. */
function lastCopies (names: readonly string[], order: RegExp): string[] {
  const place = (name: string): readonly [number, number] => {
    const found = order.exec(name)
    return [Number(found?.[1] ?? 0), Number(found?.[2] ?? 0)]
  }
  return [...names].sort((a, b) => (place(a)[0] - place(b)[0]) || (place(a)[1] - place(b)[1]) || a.localeCompare(b)).slice(-MAX_LISTED)
}

/** The copy of the file at `path` that a set-aside keeps beside it, made at `stamp`; the name of one that stands already with the same bytes. Throws when none can be made. */
export const setAsideCopy = (path: string, stamp: string): string => copyBeside(path, SET_ASIDE_PREFIX, stamp, { ending: SET_ASIDE_ENDING, maxBytes: MAX_SET_ASIDE_BYTES })

/** The copies beside the file at `path`, by name: the ones made when it was found not to be read, then the ones a set-aside made. At most the last ten of each kind, and every name the copier counts. */
export function copiesBeside (path: string): string[] {
  const corrupt = new RegExp(`^${basename(path).replace('.', '\\.')}\\.corrupt(?:-(\\d+))?$`)
  return [
    ...lastCopies(readdirSync(dirname(path)).filter((name) => corrupt.test(name)), corrupt),
    ...lastCopies(copyNamesBeside(path, SET_ASIDE_PREFIX, true, SET_ASIDE_ENDING), SET_ASIDE_COPY)
  ]
}
