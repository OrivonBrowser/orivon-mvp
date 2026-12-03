import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LibraryRef } from '../../../integrations/library-ref.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createLibraryStore } from '../library-store.js'
import type { ByteSource, LibraryStore, LibraryStoreOptions } from '../library-store.js'

const MAGIC = new Uint8Array([0x00, 0x61, 0x73, 0x6d])
export const bytesOf = (text: string): Uint8Array => Uint8Array.from([...MAGIC, ...new TextEncoder().encode(text)])
export const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
export const hashOf = (text: string): string => sha(bytesOf(text))
export const refOf = (bytes: Uint8Array, name = 'sqlite3'): LibraryRef => ({ id: `lib.${name}`, version: '3.46.0', sha256: sha(bytes) })
export const sourceOf = (bytes: Uint8Array): ByteSource => ({ byteLength: bytes.byteLength, chunks: (async function * () { yield bytes })() })
export const A = 'https://a.example'
export const B = 'https://b.example'
/** What the integrations' records name when they name nothing: the sweep may judge a copy. */
export const NOTHING_NAMED = (): { readonly hashes: ReadonlySet<string>, readonly blind: boolean } => ({ hashes: new Set(), blind: false })
/** What the integrations' records name when they name exactly `hashes`. */
export const namedAs = (...hashes: string[]) => (): { readonly hashes: ReadonlySet<string>, readonly blind: boolean } => ({ hashes: new Set(hashes), blind: false })
export const filesOf = (...texts: string[]): string[] => texts.map((text) => `${hashOf(text)}.wasm`).sort()

export interface Rig {
  readonly root: string
  readonly logged: string[]
  readonly noted: NewProblem[]
  /** Starts the store over the folder, as the browser does at launch. */
  readonly start: (more?: Partial<LibraryStoreOptions>) => LibraryStore
  /** Puts a copy in the folder under its hash, as a download left it. */
  readonly put: (text: string) => string
  readonly index: (text: string) => void
  readonly indexText: () => string
  readonly wasm: () => string[]
  readonly aside: (name: string, text: string) => void
}

const made: string[] = []
/** Removes the folders the rigs of a test made; call it in `afterEach`. */
export function cleanRigs (): void {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
}

export function rig (): Rig {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-libraries-'))
  made.push(folder)
  const root = join(folder, 'libraries')
  mkdirSync(root, { recursive: true })
  const logged: string[] = []
  const noted: NewProblem[] = []
  return {
    root,
    logged,
    noted,
    start: (more = {}) => createLibraryStore({ root, now: () => 1_000, log: (message) => { logged.push(message) }, note: (problem) => { noted.push(problem) }, ...more }),
    put: (text) => {
      const bytes = bytesOf(text)
      writeFileSync(join(root, `${sha(bytes)}.wasm`), bytes)
      return sha(bytes)
    },
    index: (text) => { writeFileSync(join(root, 'index.json'), text) },
    indexText: () => readFileSync(join(root, 'index.json'), 'utf8'),
    wasm: () => readdirSync(root).filter((name) => name.endsWith('.wasm')).sort(),
    aside: (name, text) => { writeFileSync(join(root, name), text) }
  }
}

/** An entry as the index writes one for the copy of `text`. */
export const entryOf = (text: string, more: Record<string, unknown> = {}): Record<string, unknown> => {
  const bytes = bytesOf(text)
  return { id: 'lib.sqlite3', version: '3.46.0', sha256: sha(bytes), bytes: bytes.byteLength, firstFetchMs: 500, usedBy: [A], ...more }
}

/** The index file for `entries` and members beside them. */
export const indexOf = (entries: readonly unknown[], more: Record<string, unknown> = {}): string => JSON.stringify({ version: 1, libraries: entries, ...more })

/** The hash as a list of bytes: a form `hash-names.ts` does not read, so that nothing but a protection written into the index can keep the copy. */
export const asBytes = (hash: string): number[] => [...Buffer.from(hash, 'hex')]

const LIMIT = 8 * 1024 * 1024

/** An index of `entries` and one more element of filler, made `room` bytes short of the size this build reads. */
export function indexWithRoom (entries: readonly unknown[], room: number): string {
  const made = (filler: number): string => indexOf([...entries, 'x'.repeat(filler)])
  return made(LIMIT - room - made(0).length)
}

/** The identity `open` gives the file held for `sha256`, which the loader hands `markUnusable`. */
export async function identityOf (store: LibraryStore, sha256: string): Promise<string> {
  const opened = await store.open(sha256)
  await opened?.close()
  return opened?.identity ?? ''
}
