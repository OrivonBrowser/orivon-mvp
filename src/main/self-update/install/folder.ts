// The folder every profile of an install shares, <registry folder>/updates, and the files in it. Everything read back
// is taken as anybody may have written it.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { InstallKind } from '../auto-update-types.js'
import { windowsCommandLine } from './command-line.js'
import { MANIFEST_NAME, MAX_MANIFEST_BYTES, MAX_SIGNATURE_BYTES, SIGNATURE_NAME } from '../update-manifest.js'
import { bootTimeMs, isPidRecordAlive, pidRecordFor, pidRecordFrom, processIsAlive } from '../../launch/pid-liveness.js'
import type { PidRecord } from '../../launch/pid-liveness.js'

/** An installer that has not finished by now is taken as gone: its process id may belong to something else. */
export const INSTALLING_MAX_MS = 15 * 60_000

export interface Folder {
  readonly root: string
  /** Where a download goes and resumes from: its files of other versions are removed there, so nothing else lives in it. */
  readonly download: string
  /** The list, the signature and the package of the update that waits. */
  readonly staged: string
  readonly ready: string
  readonly claim: string
  readonly inUse: string
  readonly installing: string
  /** Written by a start that arrived while an installer ran, or for a restart: the installer then starts Orivon. */
  readonly openAfter: string
  /** The exit code of the .deb's helper, left for the next process to read. */
  readonly helperExit: string
}

export function folderIn (registryDir: string): Folder {
  const root = join(registryDir, 'updates')
  return {
    root,
    download: join(root, 'download'),
    staged: join(root, 'staged'),
    ready: join(root, 'ready.json'),
    claim: join(root, 'claim'),
    inUse: join(root, 'in-use'),
    installing: join(root, 'installing.json'),
    openAfter: join(root, 'open-after'),
    helperExit: join(root, 'helper-exit')
  }
}

export const makeFolders = (folder: Folder): void => {
  for (const path of [folder.root, folder.download, folder.staged, folder.inUse]) mkdirSync(path, { recursive: true, mode: 0o700 })
}

export interface ReadyRecord {
  readonly version: string
  readonly kind: InstallKind
  readonly target: string
  readonly attempts: number
  readonly package: string
}

const readJson = (path: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** Put in place in one rename, so a reader never sees half a file. */
export function writeFile (path: string, text: string): void {
  const next = `${path}.${process.pid}`
  writeFileSync(next, text, { mode: 0o600 })
  renameSync(next, path)
}

const KINDS: readonly string[] = ['appimage', 'unpacked', 'deb', 'nsis', 'mac']

export function readReady (folder: Folder): ReadyRecord | null {
  const value = readJson(folder.ready)
  if (value === null) return null
  const { version, kind, target, attempts, package: name } = value
  if (typeof version !== 'string' || typeof kind !== 'string' || !KINDS.includes(kind) || typeof target !== 'string') return null
  if (typeof attempts !== 'number' || !Number.isInteger(attempts) || attempts < 0) return null
  // A plain file name: it is joined to a folder this program chooses.
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return null
  return { version, kind: kind as InstallKind, target, attempts, package: name }
}

export const writeReady = (folder: Folder, record: ReadyRecord): void => { writeFile(folder.ready, JSON.stringify(record)) }

/** The bytes of a plain file of at most `max` bytes; throws for anything else. What is measured is the file that is read. */
function readAtMost (path: string, max: number): Buffer {
  const handle = openSync(path, 'r')
  try {
    const found = fstatSync(handle)
    if (!found.isFile() || found.size > max) throw new Error('not a file of that size')
    return readFileSync(handle)
  } finally {
    closeSync(handle)
  }
}

/** The bytes and signature of the waiting update's list, or null. */
export function readStagedList (folder: Folder): { list: Uint8Array, signature: string } | null {
  try {
    return { list: readAtMost(join(folder.staged, MANIFEST_NAME), MAX_MANIFEST_BYTES), signature: readAtMost(join(folder.staged, SIGNATURE_NAME), MAX_SIGNATURE_BYTES).toString('utf8') }
  } catch {
    return null
  }
}

/** Whether the file at `path` has this size and SHA-256. Synchronous: the browser is closing. */
export function fileMatches (path: string, size: number, sha256: string): boolean {
  let handle: number | undefined
  try {
    handle = openSync(path, 'r')
    const found = fstatSync(handle)
    if (!found.isFile() || found.size !== size) return false
    const hash = createHash('sha256')
    const chunk = Buffer.alloc(1 << 20)
    for (let read = readSync(handle, chunk); read > 0; read = readSync(handle, chunk)) hash.update(chunk.subarray(0, read))
    return hash.digest('hex') === sha256
  } catch {
    return false
  } finally {
    if (handle !== undefined) closeSync(handle)
  }
}

/** `fileMatches` without holding the thread up, for the work done while the browser runs. */
export async function fileMatchesSoon (path: string, size: number, sha256: string): Promise<boolean> {
  let handle: FileHandle | undefined
  try {
    handle = await open(path, 'r')
    const found = await handle.stat()
    if (!found.isFile() || found.size !== size) return false
    const hash = createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk as Buffer)
    return hash.digest('hex') === sha256
  } catch {
    return false
  } finally {
    await handle?.close()
  }
}

export interface Alive {
  readonly probe?: (pid: number) => boolean
}

const alive = (record: PidRecord, probe: (pid: number) => boolean = processIsAlive): boolean => isPidRecordAlive(record, probe)

/** Says that this process of this install lives; the return takes it back. */
export function markInUse (folder: Folder, target: string, pid = process.pid): () => void {
  mkdirSync(folder.inUse, { recursive: true, mode: 0o700 })
  const path = join(folder.inUse, `${pid}.json`)
  writeFile(path, JSON.stringify({ ...pidRecordFor(pid), target }))
  return () => { rmSync(path, { force: true }) }
}

/** A boot time off by less than this is a corrected clock, by more an earlier boot. */
export const CLOCK_CORRECTED_MS = 10 * 60_000

/**
 * `isPidRecordAlive`, except that where there is no boot id a corrected clock does not make a browser that is open look
 * gone, which would let an installer end it.
 */
function stillOpen (record: PidRecord, probe?: (pid: number) => boolean): boolean {
  if (record.bootId !== undefined) return alive(record, probe)
  if (record.bootTime !== undefined && Math.abs(bootTimeMs() - record.bootTime) > CLOCK_CORRECTED_MS) return false
  return alive({ pid: record.pid }, probe)
}

/** Whether another process of this install lives. Records of processes that are gone are removed. */
export function othersAlive (folder: Folder, target: string, { probe }: Alive = {}, pid = process.pid): boolean {
  let names: string[]
  try { names = readdirSync(folder.inUse) } catch { return false }
  let others = false
  for (const name of names) {
    const path = join(folder.inUse, name)
    if (!name.endsWith('.json')) continue
    let record: PidRecord | null = null
    const value = readJson(path)
    try { record = pidRecordFrom(JSON.stringify(value)) } catch { record = null }
    if (record === null || !stillOpen(record, probe)) { rmSync(path, { force: true }); continue }
    if (record.pid !== pid && value?.['target'] === target) others = true
  }
  return others
}

const claimHolder = (path: string, probe?: (pid: number) => boolean): 'alive' | 'gone' => {
  try {
    const record = pidRecordFrom(readFileSync(path, 'utf8'))
    return record !== null && alive(record, probe) ? 'alive' : 'gone'
  } catch {
    return 'gone'
  }
}

/** The one lock on updating: null while a living process holds it. The return gives it back. */
export function takeClaim (folder: Folder, { probe }: Alive = {}, pid = process.pid): (() => void) | null {
  mkdirSync(folder.root, { recursive: true, mode: 0o700 })
  const mine = JSON.stringify(pidRecordFor(pid))
  for (let tried = 0; tried < 2; tried++) {
    try {
      writeFileSync(folder.claim, mine, { flag: 'wx', mode: 0o600 })
      return () => {
        try { if (readFileSync(folder.claim, 'utf8') === mine) rmSync(folder.claim, { force: true }) } catch { /* already gone */ }
      }
    } catch {
      if (claimHolder(folder.claim, probe) === 'alive') return null
      rmSync(folder.claim, { force: true })
    }
  }
  return null
}

/** NSIS reads a string of about this many characters; more would be cut in the middle of an argument. */
const WINDOWS_LINE_MAX = 900

/** The file that goes with `open-after` when what it holds names an address. */
export const addressed = (folder: Folder): string => `${folder.openAfter}.address`

/**
 * What Orivon is to be started with once an installer is done, for the reader that will start it: a command line in
 * UTF-16 for build/installer.nsh, one argument a line for the .deb's script. Arguments that name an address are not
 * replaced by later ones that do not.
 */
export function writeOpenAfter (folder: Folder, platform: NodeJS.Platform, args: readonly string[], hasAddress: boolean): void {
  if (!hasAddress && existsSync(folder.openAfter) && existsSync(addressed(folder))) return
  let kept = args.filter((argument) => !/[\r\n\0]/.test(argument))
  if (platform === 'win32') while (kept.length > 0 && windowsCommandLine(kept).length > WINDOWS_LINE_MAX) kept = kept.slice(0, -1)
  const next = `${folder.openAfter}.${process.pid}`
  writeFileSync(next, platform === 'win32' ? Buffer.from(windowsCommandLine(kept), 'utf16le') : kept.map((argument) => `${argument}\n`).join(''), { mode: 0o600 })
  renameSync(next, folder.openAfter)
  if (hasAddress) writeFileSync(addressed(folder), '')
  else rmSync(addressed(folder), { force: true })
}

export interface Installing {
  readonly version: string
  readonly target: string
}

export function writeInstalling (folder: Folder, what: Installing, pid: number, now = Date.now()): void {
  writeFile(folder.installing, JSON.stringify({ ...pidRecordFor(pid), ...what, startedAt: now }))
}

/** The installer that is replacing this install right now, or null. */
export function installerRunning (folder: Folder, target: string, { probe }: Alive = {}, now = Date.now(), pid = process.pid): Installing | null {
  const value = readJson(folder.installing)
  if (value === null || value['target'] !== target || typeof value['version'] !== 'string' || typeof value['startedAt'] !== 'number') return null
  if (now - value['startedAt'] > INSTALLING_MAX_MS) return null
  try {
    const record = pidRecordFrom(JSON.stringify(value))
    // The .deb's script becomes the Orivon it starts, under the recorded process id.
    return record !== null && record.pid !== pid && alive(record, probe) ? { version: value['version'], target } : null
  } catch {
    return null
  }
}
