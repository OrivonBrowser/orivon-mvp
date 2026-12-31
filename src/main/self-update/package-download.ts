// Fetches one package of a signed release into a folder and keeps it only if it is exactly what the signed list says:
// `<name>.part`, then a rename. An interrupted call leaves the `.part`, and the next one goes on from it. What is trusted
// is the signed size and hash, not the address the bytes came from. The fetch is injected; no Electron.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DownloadProgress, PackageFile } from './auto-update-types.js'

/** A request for one address, with the headers given and no other identity. */
export type PackageFetch = (url: string, init: { readonly headers: Record<string, string>, readonly signal: AbortSignal }) => Promise<Response>

export interface PackageDownload {
  readonly fetch: PackageFetch
  readonly url: string
  readonly dir: string
  /** The version of the release: packages of any other version in `dir` are removed. */
  readonly version: string
  readonly file: PackageFile
  /** How long the server may take to start answering, and how long the body may go without a byte. There is no total limit. */
  readonly idleMs: number
  readonly progress: (at: DownloadProgress) => void
  readonly signal: AbortSignal
}

export const WRONG_DOWNLOAD = "The download does not match the release's signed size and checksum, so it was thrown away."
const STALLED = 'The download stalled: no data arrived for too long.'

/** A package of Orivon, or what a download of one left: group 1 is its version. */
const PACKAGE_NAME = /^(?:Orivon(?:-Setup)?-|orivon_)(\d+\.\d+\.\d+)[-_][A-Za-z0-9._-]*$/

async function removeOtherVersions (dir: string, version: string): Promise<void> {
  for (const name of await readdir(dir)) {
    const found = PACKAGE_NAME.exec(name)?.[1]
    if (found !== undefined && found !== version) await rm(join(dir, name), { recursive: true, force: true })
  }
}

/** The size of the plain file at `path`, or 0 when there is none; anything else there is removed. */
async function sizeOfFile (path: string): Promise<number> {
  try {
    const info = await lstat(path)
    if (info.isFile()) return info.size
    await rm(path, { recursive: true, force: true })
  } catch { /* nothing there */ }
  return 0
}

/** Kept free beyond what the update itself takes. */
const SPACE_MARGIN = 500 * 1024 * 1024
/** A package is copied or unpacked beside the install: this many times its size is allowed for that. */
const SPACE_PER_PACKAGE = 3

/** The bytes fetching `file` and making it ready may take, with `have` of it already on disk. */
export const spaceFor = (file: PackageFile, have = 0): number => Math.max(0, file.size - have) + SPACE_PER_PACKAGE * file.size + SPACE_MARGIN

/** The free bytes of the disk `path` is on, asked of its nearest folder that exists; undefined where that cannot be asked. */
async function freeBytes (path: string): Promise<number | undefined> {
  for (let at = path; ; at = dirname(at)) {
    try {
      const stats = await statfs(at)
      return stats.bavail * stats.bsize
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(at) === at) return undefined
    }
  }
}

/** The bytes needed to fetch `file` into `dir` and make it ready, when the disk has less; else undefined, also when the disk cannot be asked. */
export async function shortOfSpace (dir: string, file: PackageFile, free: (path: string) => Promise<number | undefined> = freeBytes): Promise<number | undefined> {
  let have = 0
  for (const path of [join(dir, `${file.name}.part`), join(dir, file.name)]) {
    have = Math.max(have, await lstat(path).then((info) => (info.isFile() ? info.size : 0), () => 0))
  }
  const needed = spaceFor(file, have)
  const available = await free(dir)
  return available !== undefined && available < needed ? needed : undefined
}

async function hashFile (path: string): Promise<ReturnType<typeof createHash>> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash
}

async function syncPath (path: string): Promise<void> {
  const handle = await open(path, 'r+')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** Waits for `step`, ending the wait when the download is stopped or nothing arrives for `idleMs`. */
function watch (stop: AbortController, idleMs: number): <T>(step: Promise<T>) => Promise<T> {
  return async (step) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let off = (): void => {}
    const ended = new Promise<never>((_resolve, reject) => {
      const onAbort = (): void => { reject(stop.signal.reason) }
      if (stop.signal.aborted) onAbort()
      stop.signal.addEventListener('abort', onAbort, { once: true })
      off = () => { stop.signal.removeEventListener('abort', onAbort) }
      timer = setTimeout(() => { stop.abort(new Error(STALLED)) }, idleMs)
    })
    try {
      return await Promise.race([step, ended])
    } finally {
      clearTimeout(timer)
      off()
    }
  }
}

/** Whether a 206 continues exactly from byte `from` of a file of `size` bytes. */
function continues (response: Response, from: number, size: number): boolean {
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
  return range !== null && Number(range[1]) === from && Number(range[3]) === size
}

/**
 * The path of the verified package. Rejects with a sentence for the log: the `.part` stays when the transfer broke off,
 * and is removed when what arrived is not the signed file.
 */
export async function downloadPackage (request: PackageDownload): Promise<string> {
  const { dir, file, signal, progress } = request
  signal.throwIfAborted()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await removeOtherVersions(dir, request.version)
  const done = join(dir, file.name)
  const part = `${done}.part`

  if (await sizeOfFile(done) === file.size && (await hashFile(done)).digest('hex') === file.sha256) return done
  await rm(done, { force: true })

  let have = await sizeOfFile(part)
  if (have >= file.size) {
    if (have === file.size && (await hashFile(part)).digest('hex') === file.sha256) {
      await syncPath(part)
      await rename(part, done)
      return done
    }
    await rm(part, { force: true })
    have = 0
  }

  const stop = new AbortController()
  const onAbort = (): void => { stop.abort(signal.reason) }
  signal.addEventListener('abort', onAbort, { once: true })
  const wait = watch(stop, request.idleMs)
  const ask = async (from: number): Promise<Response> => await wait(request.fetch(request.url, {
    headers: from === 0 ? {} : { range: `bytes=${String(from)}-` },
    signal: stop.signal
  }))

  try {
    let response = await ask(have)
    // A range the server cannot serve, or serves from elsewhere: what is on disk is not the start of its file.
    if (have > 0 && (response.status === 416 || (response.status === 206 && !continues(response, have, file.size)))) {
      response.body?.cancel().catch(() => {})
      await rm(part, { force: true })
      have = 0
      response = await ask(0)
    }
    const resumed = have > 0 && response.status === 206
    if (!resumed && response.status !== 200) {
      response.body?.cancel().catch(() => {})
      throw new Error(`The server answered ${String(response.status)} for the package.`)
    }
    if (response.body === null) throw new Error('The server sent no data for the package.')

    const hash = resumed ? await hashFile(part) : createHash('sha256')
    let received = resumed ? have : 0
    const reader = response.body.getReader()
    const handle = await open(part, resumed ? 'a' : 'w', 0o600)
    try {
      for (;;) {
        const step = await wait(reader.read())
        if (step.done) break
        received += step.value.byteLength
        if (received > file.size) {
          await rm(part, { force: true })
          throw new Error(WRONG_DOWNLOAD)
        }
        hash.update(step.value)
        await handle.writeFile(step.value)
        progress({ received, total: file.size })
      }
      await handle.sync()
    } finally {
      reader.cancel().catch(() => {})
      await handle.close()
    }
    if (received < file.size) throw new Error('The download ended before the whole package had arrived.')
    if (hash.digest('hex') !== file.sha256) {
      await rm(part, { force: true })
      throw new Error(WRONG_DOWNLOAD)
    }
    await rename(part, done)
    return done
  } catch (error) {
    // A full disk: what arrived goes, so that it is not what keeps the disk full.
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC') await rm(part, { force: true })
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}
