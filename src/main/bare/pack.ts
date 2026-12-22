// The worker pack: the folder an app's build writes, `pack.json` and the files it lists. It is read from the app through a
// `PackSource`, checked in full before anything is written, and written out as regular files under a folder only Orivon
// creates. Electron-free: the bytes come in through `source`, and `pack-sources.ts` makes the real ones.
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { collisionKey, decodePercentEscapes, isValidCanonicalPath } from '../../broker/policy/canonical-path.js'
import { urlCharacterIn } from '../../broker/policy/pack-path.js'

export const PACK_FORMAT = 'orivon-bare-pack/1'
export const PACK_JSON = 'pack.json'
/** `pack.json` lists up to the file limit, a few hundred bytes each. */
export const PACK_JSON_MAX_BYTES = 8 * 1024 * 1024
const COMPLETE_MARKER = '.orivon-pack-complete'
/** How many files are read and written at once: a loopback dev server and a disk both keep up with a few. */
const PARALLEL_FILES = 4
/** How old a folder of an earlier pack is before it is removed, where the app's files are pinned; a loopback page's earlier folders go at once. */
export const PRUNE_AFTER_MS = 24 * 60 * 60 * 1000
const OWN_NAME = /^[0-9a-f]{64}(\.partial-[0-9a-f]+)?$/

export interface PackLimits {
  readonly maxFiles: number
  readonly maxBytes: number
}

export interface PackFile {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
}

export interface Pack {
  /** SHA-256 of `pack.json`'s bytes: the name of the folder the pack is written to. */
  readonly sha256: string
  readonly files: readonly PackFile[]
}

export type PackRead = { readonly ok: true, readonly bytes: Uint8Array } | { readonly ok: false, readonly reason: string }

/** Where the pack's bytes come from: the installed bundle, or a loopback dev server. `path` is pack-relative; a file longer than `maxBytes` is a failure. */
export interface PackSource {
  read (path: string, maxBytes: number): Promise<PackRead>
}

export type PackResult<T> = ({ readonly ok: true } & T) | { readonly ok: false, readonly message: string }

const refuse = (message: string): { readonly ok: false, readonly message: string } => ({ ok: false, message })

class PackFailure extends Error {}

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const reasonOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
const BASE = 'https://pack.invalid'

/** A path as one short quoted line, for a message: what a pack names is the app's own text. */
function shown (path: string): string {
  return JSON.stringify(path.length > 80 ? `${path.slice(0, 80)}...` : path)
}

/** The percent-encoded path `/<path>` the loader's bundle is keyed by, or undefined when parsing it would change it. */
export function canonicalOf (path: string): string | undefined {
  let canonical: string
  try {
    canonical = new URL(`/${path}`, BASE).pathname
  } catch {
    return undefined
  }
  return isValidCanonicalPath(canonical) && decodePercentEscapes(canonical) === `/${path}` ? canonical : undefined
}

/**
 * Why `path` cannot name a pack file, or undefined when it can. The pack is written on every platform, so one set of rules
 * holds on all of them: no absolute path, `.` or `..`, backslash, NUL, `%`, `?` or `#`, and none of the names the bundle's own
 * canonical-path rules refuse (trailing dot or space, a Windows device name, `:`, `|`, a control character).
 */
export function packPathProblem (path: unknown): string | undefined {
  if (typeof path !== 'string' || path === '') return 'a path is empty or not a string'
  if (path.startsWith('/')) return `${shown(path)} is absolute`
  if (path.includes('\\')) return `${shown(path)} holds a backslash`
  if (path.includes('\0')) return `${shown(path)} holds a NUL`
  if (path.split('/').some((segment) => segment === '..' || segment === '.')) return `${shown(path)} holds a "." or ".." segment`
  const character = urlCharacterIn(path)
  if (character !== undefined) return `${shown(path)} holds a "${character}"`
  if (canonicalOf(path) === undefined) return `${shown(path)} is not a path the bundle can hold`
  return undefined
}

/** Why `folder` cannot be a manifest's `pack`, or undefined: a relative folder ending in `/`. */
export function packFolderProblem (folder: unknown): string | undefined {
  if (typeof folder !== 'string' || !folder.endsWith('/') || folder === '/') return 'the pack folder is not a relative folder ending in "/"'
  return packPathProblem(folder.slice(0, -1))
}

/** The folders a file's path sits in, shallowest first: `a/b/c.js` is in `a` and `a/b`. */
function foldersOf (path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

/** `pack.json`'s bytes, read as the pack they describe, or the first reason they are refused. Nothing is written. */
export function parsePack (bytes: Uint8Array, limits: PackLimits): PackResult<{ readonly pack: Pack }> {
  if (bytes.byteLength > PACK_JSON_MAX_BYTES) return refuse(`${PACK_JSON} is over ${String(PACK_JSON_MAX_BYTES)} bytes`)
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return refuse(`${PACK_JSON} is not JSON`)
  }
  if (!isRecord(json) || json['format'] !== PACK_FORMAT) return refuse(`${PACK_JSON} is not in the format ${PACK_FORMAT}`)
  const list = json['files']
  if (!Array.isArray(list) || list.length === 0) return refuse(`${PACK_JSON} lists no files`)
  if (list.length > limits.maxFiles) return refuse(`${PACK_JSON} lists more than ${String(limits.maxFiles)} files`)
  const files: PackFile[] = []
  const keys = new Set<string>()
  const folderKeys = new Set<string>()
  let total = 0
  for (const entry of list as unknown[]) {
    if (!isRecord(entry)) return refuse(`${PACK_JSON} holds a file entry that is not an object`)
    const path = entry['path']
    const problem = packPathProblem(path)
    if (problem !== undefined) return refuse(problem)
    const name = path as string
    const bytesDeclared = entry['bytes']
    if (typeof bytesDeclared !== 'number' || !Number.isSafeInteger(bytesDeclared) || bytesDeclared < 0) return refuse(`${shown(name)} has no valid size`)
    const digest = entry['sha256']
    if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) return refuse(`${shown(name)} has no valid sha256`)
    total += bytesDeclared
    if (total > limits.maxBytes) return refuse(`${PACK_JSON} lists more than ${String(limits.maxBytes)} bytes in all`)
    // The same file on a filesystem that ignores case or composes accents: one name, so one entry.
    const key = collisionKey(canonicalOf(name) ?? name)
    if (keys.has(key)) return refuse(`${shown(name)} repeats another path`)
    keys.add(key)
    for (const folder of foldersOf(name)) folderKeys.add(collisionKey(canonicalOf(folder) ?? folder))
    files.push({ path: name, bytes: bytesDeclared, sha256: digest })
  }
  for (const key of keys) if (folderKeys.has(key)) return refuse(`${PACK_JSON} names a path as both a file and a folder`)
  return { ok: true, pack: { sha256: sha256Hex(bytes), files } }
}

/** Folders whose every file this run of Orivon has hashed: after that, sizes are enough. */
const verified = new Set<string>()

/** Folders a start is preparing or about to use, with how many hold each: pruning leaves them and their staging folders. */
const preparing = new Map<string, number>()

/** The pruning under way in each app's folder; a start waits for it before it reads a folder it holds. */
const pruning = new Map<string, Promise<void>>()

/** Marks `dir` as in use by a start; the returned function lets go, once. */
function hold (dir: string): () => void {
  preparing.set(dir, (preparing.get(dir) ?? 0) + 1)
  let held = true
  return () => {
    if (!held) return
    held = false
    const left = (preparing.get(dir) ?? 1) - 1
    if (left > 0) preparing.set(dir, left)
    else preparing.delete(dir)
  }
}

/**
 * Whether `dir` holds exactly this pack as an earlier run wrote it: its marker, and every file a regular file of the right
 * size. The first time this run uses a folder every file's hash is checked too, since the disk may have changed under it.
 */
async function isComplete (dir: string, pack: Pack): Promise<boolean> {
  try {
    const folder = await lstat(dir)
    if (!folder.isDirectory()) return false
    const marker = join(dir, COMPLETE_MARKER)
    if (!(await lstat(marker)).isFile() || (await readFile(marker, 'utf8')) !== `${pack.sha256}\n`) return false
    for (const file of pack.files) {
      const path = join(dir, ...file.path.split('/'))
      const stat = await lstat(path)
      if (!stat.isFile() || stat.size !== file.bytes) return false
      if (!verified.has(dir) && sha256Hex(await readFile(path)) !== file.sha256) return false
    }
    verified.add(dir)
    return true
  } catch {
    return false
  }
}

async function eachLimited<T> (items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  let failed = false
  let failure: unknown
  const lane = async (): Promise<void> => {
    while (!failed) {
      const item = items[next]
      next += 1
      if (item === undefined) return
      try {
        await work(item)
      } catch (error) {
        failed = true
        failure = error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane))
  if (failed) throw failure
}

async function writeFiles (source: PackSource, staging: string, pack: Pack): Promise<void> {
  // The staging folder is new and ours, so a folder made here is never a link someone else left: each is made by itself
  // (no `recursive`) and a name that already exists is an error.
  const folders = [...new Set(pack.files.flatMap((file) => foldersOf(file.path)))].sort((a, b) => a.split('/').length - b.split('/').length)
  for (const folder of folders) await mkdir(join(staging, ...folder.split('/')), { mode: 0o700 })
  await eachLimited(pack.files, PARALLEL_FILES, async (file) => {
    const read = await source.read(file.path, file.bytes)
    if (!read.ok) throw new PackFailure(`${shown(file.path)} could not be read: ${read.reason}`)
    if (read.bytes.byteLength !== file.bytes) throw new PackFailure(`${shown(file.path)} has ${String(read.bytes.byteLength)} bytes and ${PACK_JSON} says ${String(file.bytes)}`)
    if (sha256Hex(read.bytes) !== file.sha256) throw new PackFailure(`${shown(file.path)} does not match its sha256 in ${PACK_JSON}`)
    // `wx` is O_CREAT | O_EXCL: it fails on anything already there and never follows a link at the last name.
    await writeFile(join(staging, ...file.path.split('/')), read.bytes, { flag: 'wx', mode: 0o600 })
  })
}

async function removeEarlier (nativeRoot: string, keep: () => readonly string[], now: number, minAgeMs: number): Promise<void> {
  try {
    for (const name of await readdir(nativeRoot)) {
      if (!OWN_NAME.test(name)) continue
      const path = join(nativeRoot, name)
      const stat = await lstat(path)
      if (minAgeMs > 0 && now - stat.mtimeMs < minAgeMs) continue
      // Read after the wait above, with nothing between it and the removal: a start that holds the folder now keeps it.
      if (keep().includes(name) || preparing.has(join(nativeRoot, name.slice(0, 64)))) continue
      verified.delete(path)
      await rm(path, { recursive: true, force: true })
    }
  } catch {
    // Disk space only: the next start tries again.
  }
}

/**
 * Removes the earlier packs of this app that nothing needs: not in `keep`, not held by a start, and at least `minAgeMs`
 * old. Never throws; names that are not ours are left alone.
 */
export async function prunePacks (nativeRoot: string, keep: readonly string[] | (() => readonly string[]), now: number = Date.now(), minAgeMs: number = PRUNE_AFTER_MS): Promise<void> {
  const kept = typeof keep === 'function' ? keep : () => keep
  const run = (pruning.get(nativeRoot) ?? Promise.resolve()).then(async () => { await removeEarlier(nativeRoot, kept, now, minAgeMs) })
  pruning.set(nativeRoot, run)
  await run
  if (pruning.get(nativeRoot) === run) pruning.delete(nativeRoot)
}

export interface PreparedPack {
  /** The folder the pack is in, `<nativeRoot>/<sha256 of pack.json>`. */
  readonly dir: string
  readonly pack: Pack
}

const inflight = new Map<string, Promise<PackResult<PreparedPack>>>()

export interface PrepareOptions {
  /** How old an earlier folder must be to be removed once a new one is written; `PRUNE_AFTER_MS` by default, 0 for a loopback page. */
  readonly pruneAfterMs?: number
  /** Takes the way to let go of the folder. It is kept from pruning until then, so call it once a running worker is counted in `keep`. */
  readonly onHold?: (release: () => void) => void
}

async function ensureFolder (source: PackSource, nativeRoot: string, pack: Pack, keep: () => readonly string[], pruneAfterMs: number): Promise<PackResult<PreparedPack>> {
  const dir = join(nativeRoot, pack.sha256)
  try {
    await pruning.get(nativeRoot)
    if (await isComplete(dir, pack)) return { ok: true, dir, pack }
    await mkdir(nativeRoot, { recursive: true, mode: 0o700 })
    // Something is there that is not this complete pack: a half-made folder, or a file or link put in its place.
    verified.delete(dir)
    await rm(dir, { recursive: true, force: true })
    const staging = join(nativeRoot, `${pack.sha256}.partial-${randomBytes(6).toString('hex')}`)
    await mkdir(staging, { mode: 0o700 })
    try {
      await writeFiles(source, staging, pack)
      // Last, so a folder with the marker is a folder every file was written to.
      await writeFile(join(staging, COMPLETE_MARKER), `${pack.sha256}\n`, { flag: 'wx', mode: 0o600 })
      await rename(staging, dir)
      verified.add(dir)
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
    await prunePacks(nativeRoot, () => [pack.sha256, ...keep()], Date.now(), pruneAfterMs)
    return { ok: true, dir, pack }
  } catch (error) {
    return refuse(error instanceof PackFailure ? error.message : `the pack could not be written: ${reasonOf(error)}`)
  }
}

/**
 * Reads `pack.json` from `source`, checks it and every file it lists, and returns the folder holding them under
 * `nativeRoot`: reused when it is already complete, written otherwise. `keep` names folders (by `pack.sha256`) a running
 * worker still reads, which pruning never removes; it is read when pruning runs. Two calls for one pack share one write.
 */
export async function preparePack (source: PackSource, nativeRoot: string, limits: PackLimits, keep: readonly string[] | (() => readonly string[]) = [], options: PrepareOptions = {}): Promise<PackResult<PreparedPack>> {
  const head = await source.read(PACK_JSON, PACK_JSON_MAX_BYTES)
  if (!head.ok) return refuse(`${PACK_JSON} could not be read: ${head.reason}`)
  const parsed = parsePack(head.bytes, limits)
  if (!parsed.ok) return parsed
  const key = join(nativeRoot, parsed.pack.sha256)
  options.onHold?.(hold(key))
  const running = inflight.get(key)
  if (running !== undefined) return await running
  const work = ensureFolder(source, nativeRoot, parsed.pack, typeof keep === 'function' ? keep : () => keep, options.pruneAfterMs ?? PRUNE_AFTER_MS).finally(() => { inflight.delete(key) })
  inflight.set(key, work)
  return await work
}
