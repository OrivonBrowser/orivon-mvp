// Bundled against the shim by ./e2e-node-fs-path-os.test.ts into the fixture app's page script: what a `FileHandle` from
// `fs.promises.open` does beyond reading and writing (`readv`, `readLines`, `createReadStream`, `readableWebStream`,
// `utimes` and `stat`, and its `fd` once it is closed) and `fs.promises.opendir` with `recursive`. Node 24 gives the same
// answers to every case. A run works in a folder of its own, so one repeated after a reload does not meet the files of the
// one before.

import * as fs from 'fs'
import * as fsp from 'fs/promises'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

interface ReadvResult { readonly bytesRead: number, readonly texts: string[], readonly sameBuffers: boolean }

export interface FsPromisesHandleResults {
  /** The folder of the app's files this run worked in. */
  readonly root?: string
  /** The handle's `fd` while it is open and after `close()`, and that a call on it after the close fails. */
  readonly descriptor?: Outcome<{ openIsNumber: boolean, openIsNotNegative: boolean, closed: number, readAfterClose: string }>
  /** `readv` at the cursor, at a position, and past the end. */
  readonly readv?: Outcome<{ atCursor: ReadvResult, positional: ReadvResult, atEnd: ReadvResult }>
  /** The lines `readLines` gives a file, a file that ends with no newline, and the handle's `fd` after the loop. */
  readonly readLines?: Outcome<{ lines: string[], lastWithoutNewline: string[], fdAfterLoop: number, closeEvents: number }>
  /** What `createReadStream` of a handle reads (the file, and a range), and what class the stream is. */
  readonly stream?: Outcome<{ isReadStream: boolean, text: string, range: string, encoding: string }>
  /** What `readableWebStream` of a handle gives: the stream's class, the text it carries, and a second read of the handle. */
  readonly webStream?: Outcome<{ isReadableStream: boolean, text: string, chunkTypes: string[] }>
  /** `utimes` on a handle and what `stat` of the handle and of the path answer, and the size and kind `stat` gives. */
  readonly times?: Outcome<{ atimeMs: number, mtimeMs: number, pathMtimeMs: number, size: number, file: boolean, isStats: boolean }>
  /** The entries `opendir` yields with `recursive`: which are `fs.Dirent`s, and the folder each is listed in. */
  readonly opendir?: Outcome<{ entries: { path: string, isDirent: boolean, file: boolean, directory: boolean }[], isDir: boolean }>
  readonly error?: string
}

/** The folder of this run, and a path in it. */
let root = ''
const at = (name: string): string => `${root}/${name}`

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** The code `step` fails with, or `'no error'`. */
async function failure (step: () => unknown): Promise<string> {
  try { await step(); return 'no error' } catch (error) { return (error as { code?: string }).code ?? String(error) }
}

async function put (name: string, content: string): Promise<void> {
  await fsp.mkdir(at(name).slice(0, at(name).lastIndexOf('/')), { recursive: true })
  await fsp.writeFile(at(name), content)
}

/** The ten-byte file most cases read. Each case makes it for itself, so none depends on one that ran before it. */
async function putTen (): Promise<void> {
  await put('data/ten.txt', 'abcdefghij')
}

async function descriptorCase (): Promise<NonNullable<FsPromisesHandleResults['descriptor']>> {
  await putTen()
  const handle = await fsp.open(at('data/ten.txt'), 'r')
  const open = handle.fd
  await handle.close()
  return {
    openIsNumber: typeof open === 'number',
    openIsNotNegative: open >= 0,
    closed: handle.fd,
    readAfterClose: await failure(async () => await handle.read(new Uint8Array(1), 0, 1, 0))
  }
}

async function readvCase (): Promise<NonNullable<FsPromisesHandleResults['readv']>> {
  await putTen()
  const handle = await fsp.open(at('data/ten.txt'), 'r')
  const read = async (lengths: number[], position?: number): Promise<ReadvResult> => {
    const buffers = lengths.map((length) => new Uint8Array(length))
    const result = await handle.readv(buffers, position)
    return { bytesRead: result.bytesRead, texts: buffers.map((view) => decode(view).replaceAll('\0', '.')), sameBuffers: result.buffers === buffers }
  }
  try {
    // The first call reads at the cursor, which it moves to 7; a call at a position leaves it there, so the last reads 'hij'.
    const atCursor = await read([3, 4])
    const positional = await read([2, 2], 1)
    return { atCursor, positional, atEnd: await read([5]) }
  } finally {
    await handle.close()
  }
}

async function readLinesCase (): Promise<NonNullable<FsPromisesHandleResults['readLines']>> {
  await put('data/lines.txt', 'one\ntwo\r\nthree\n\nfive\n')
  await put('data/no-newline.txt', 'first\nlast')
  const handle = await fsp.open(at('data/lines.txt'), 'r')
  const lines: string[] = []
  let closeEvents = 0
  const reader = handle.readLines()
  reader.on('close', () => { closeEvents += 1 })
  for await (const line of reader) lines.push(line)
  const fdAfterLoop = handle.fd
  const second = await fsp.open(at('data/no-newline.txt'), 'r')
  const lastWithoutNewline: string[] = []
  for await (const line of second.readLines()) lastWithoutNewline.push(line)
  return { lines, lastWithoutNewline, fdAfterLoop, closeEvents }
}

async function streamCase (): Promise<NonNullable<FsPromisesHandleResults['stream']>> {
  const collect = async (stream: AsyncIterable<unknown>): Promise<string> => {
    let text = ''
    for await (const chunk of stream) text += typeof chunk === 'string' ? chunk : decode(chunk as Uint8Array)
    return text
  }
  await putTen()
  const handle = await fsp.open(at('data/ten.txt'), 'r')
  const stream = handle.createReadStream({ encoding: 'utf8' })
  const text = await collect(stream)
  const ranged = await fsp.open(at('data/ten.txt'), 'r')
  // `start` and `end` are inclusive byte offsets.
  const range = await collect(ranged.createReadStream({ start: 2, end: 5 }))
  return { isReadStream: stream instanceof fs.ReadStream, text, range, encoding: stream.readableEncoding ?? 'none' }
}

async function webStreamCase (): Promise<NonNullable<FsPromisesHandleResults['webStream']>> {
  await putTen()
  const handle = await fsp.open(at('data/ten.txt'), 'r')
  try {
    const stream = handle.readableWebStream()
    const reader = stream.getReader()
    const chunkTypes: string[] = []
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunkTypes.push(Object.prototype.toString.call(value))
      text += decode(value instanceof ArrayBuffer ? new Uint8Array(value) : value as Uint8Array)
    }
    return { isReadableStream: stream instanceof ReadableStream, text, chunkTypes }
  } finally {
    await handle.close()
  }
}

async function timesCase (): Promise<NonNullable<FsPromisesHandleResults['times']>> {
  await putTen()
  const handle = await fsp.open(at('data/ten.txt'), 'r+')
  try {
    await handle.utimes(1_500_000_000, new Date(1_600_000_000_000))
    const stats = await handle.stat()
    return {
      atimeMs: stats.atimeMs,
      mtimeMs: stats.mtimeMs,
      pathMtimeMs: (await fsp.stat(at('data/ten.txt'))).mtimeMs,
      size: stats.size,
      file: stats.isFile(),
      isStats: stats instanceof fs.Stats
    }
  } finally {
    await handle.close()
  }
}

async function opendirCase (): Promise<NonNullable<FsPromisesHandleResults['opendir']>> {
  await put('tree/a.txt', 'a')
  await put('tree/sub/b.txt', 'bb')
  await put('tree/sub/deeper/c.txt', 'ccc')
  const dir = await fsp.opendir(at('tree'), { recursive: true })
  const entries: { path: string, isDirent: boolean, file: boolean, directory: boolean }[] = []
  for await (const entry of dir) {
    entries.push({ path: `${entry.parentPath.slice(at('tree').length)}/${entry.name}`, isDirent: entry instanceof fs.Dirent, file: entry.isFile(), directory: entry.isDirectory() })
  }
  return { entries: entries.sort((a, b) => (a.path < b.path ? -1 : 1)), isDir: dir instanceof fs.Dir }
}

async function run (): Promise<FsPromisesHandleResults> {
  root = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  return {
    root,
    descriptor: await attempt(descriptorCase),
    readv: await attempt(readvCase),
    readLines: await attempt(readLinesCase),
    stream: await attempt(streamCase),
    webStream: await attempt(webStreamCase),
    times: await attempt(timesCase),
    opendir: await attempt(opendirCase)
  }
}

;(globalThis as unknown as { fsPromisesHandleE2e: { run: () => Promise<FsPromisesHandleResults> } }).fsPromisesHandleE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
