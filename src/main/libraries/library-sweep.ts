// What the store does with the files beside its index when it starts. A copy is removed only when nothing accounts for it: no readable entry, no
// part of the index kept as written (an entry, a key of an entry, a member of the file, the copies inherited from before the index), no set-aside
// copy of an index (`index.json.<anything>`), and no record of the integrations names its hash, in any form `hash-names.ts` reads. While anything
// holds a value that could encode a hash in a form it does not read, or the index was not read, or a record cannot be told, every copy stays.
import { lstatSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { namesInFile } from './hash-names.js'
import type { Names } from './hash-names.js'
import { INDEX_FILE } from './library-index.js'
import type { LoadedIndex } from './library-index.js'

export const COPY_FILE = /^([0-9a-f]{64})\.wasm$/

/** Why the copies that no readable entry names were left in place. */
export interface Spared {
  readonly index: number
  readonly aside: number
  readonly integration: number
  readonly doubt: number
}

export const NOTHING_SPARED: Spared = { index: 0, aside: 0, integration: 0, doubt: 0 }

export const totalSpared = (spared: Spared): number => spared.index + spared.aside + spared.integration + spared.doubt

/** What the copies of the index set aside beside it (`index.json.corrupt` and any other file that begins `index.json.`) name; undefined when one cannot be told. */
export function setAsideNames (root: string): Names | undefined {
  const hashes = new Set<string>()
  let blind = false
  for (const name of readdirSync(root)) {
    if (!name.startsWith(`${INDEX_FILE}.`) || name.endsWith('.tmp')) continue
    const names = namesInFile(join(root, name))
    if (names === undefined) return undefined
    for (const hash of names.hashes) hashes.add(hash)
    blind ||= names.blind
  }
  return { hashes, blind }
}

/** Removes a file the sweep judged stray; a folder of that name, or a file that will not go, is left and said, and never thrown out of the start. */
function removeFile (root: string, name: string, log: (message: string) => void): void {
  try {
    const path = join(root, name)
    if (lstatSync(path).isDirectory()) log(`[libraries] ${name} is a folder and is left alone`)
    else rmSync(path, { force: true })
  } catch (error) {
    log(`[libraries] ${name} could not be removed: ${String(error)}`)
  }
}

/**
 * Removes the half-written files and the copies nothing accounts for, which only a crash leaves behind, and says what it left in place that no
 * readable entry names. `integrations` is asked once, and only when a copy is left to judge; undefined from it means the records cannot be told.
 */
export function sweep (root: string, index: LoadedIndex, asides: Names | undefined, integrations: (() => Names | undefined) | undefined, log: (message: string) => void): Spared {
  const files = readdirSync(root)
  const copies = files.filter((name) => COPY_FILE.test(name))
  if (index.state === 'unreadable') {
    if (copies.length > 0) log(`[libraries] the index could not be read as a whole; copies left in place: ${String(copies.length)}, and nothing is written`)
    return { ...NOTHING_SPARED, doubt: copies.length }
  }
  const held = new Set(index.records.map((record) => record.sha256))
  const doubtful = index.state === 'absent' || index.names.blind || asides === undefined || asides.blind
  let others: Names | undefined
  let asked = false
  const spared = { index: 0, aside: 0, integration: 0, doubt: 0 }
  for (const name of files) {
    if (name.endsWith('.tmp')) {
      removeFile(root, name, log)
      continue
    }
    const sha256 = COPY_FILE.exec(name)?.[1]
    if (sha256 === undefined || held.has(sha256)) continue
    if (index.names.hashes.has(sha256)) spared.index += 1
    else if (asides?.hashes.has(sha256) === true) spared.aside += 1
    else if (doubtful) spared.doubt += 1
    else {
      if (!asked) { others = integrations?.(); asked = true }
      if (others?.hashes.has(sha256) === true) spared.integration += 1
      else if (others === undefined || others.blind) spared.doubt += 1
      else removeFile(root, name, log)
    }
  }
  const total = totalSpared(spared)
  if (total > 0) log(`[libraries] copies left in place that no readable entry names: ${String(total)} (named by the index: ${String(spared.index)}, by a copy of it set aside: ${String(spared.aside)}, by an integration record: ${String(spared.integration)}, spared by doubt: ${String(spared.doubt)})`)
  return spared
}
