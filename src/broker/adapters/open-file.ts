// `OpenedFile`, the real half of `orivon.fs.open`, over one `FileHandle`.
//
// THE DESCRIPTOR HAS ONE OWNER, the handle. The streams below are lent its number and never close it (`LENT`):
// a destroyed Node stream closes its descriptor even with `autoClose: false`, and the system hands a closed number
// to the next file or socket anything in the process opens.

import { createReadStream, createWriteStream, fstatSync, open as fsOpenCallback, read, write, writev } from 'node:fs'
import type { ReadStream, WriteStream } from 'node:fs'
import { Readable, Writable } from 'node:stream'
import { LIMITS } from '../../contracts/index.js'
import type { OpenedFile } from '../broker-contracts.js'
import type { CloseReason } from '../handles/handle-contracts.js'
import { fail } from '../errors.js'
import { modeOf } from './file-mode.js'
import { openRegular } from './open-regular.js'

/** The file system a stream on a lent descriptor uses: the real one, with a `close` that leaves the number open. */
const LENT = { open: fsOpenCallback, read, write, writev, close: (_fd: number, done: (error: NodeJS.ErrnoException | null) => void) => { done(null) } }

/** The largest read that is made without a look at the file's size. */
const SMALL_READ = 64 * 1024

/** Destroys `stream` and resolves once it has let go of the descriptor: Node holds `close` back until its pending call returns. */
async function letGo (stream: ReadStream | WriteStream): Promise<void> {
  if (stream.closed) return
  await new Promise<void>((resolve) => {
    ;(stream as NodeJS.EventEmitter).once('close', () => { resolve() })
    stream.destroy()
  })
}

/**
 * `OpenedFile` over a real `fs.promises.FileHandle`. `readable`/`writable`
 * pass an explicit `start` to `createReadStream`/`createWriteStream` -- Node
 * falls back to the shared, kernel-tracked fd position once `start` is left
 * out, and that is exactly the implicit-cursor hazard `FileHandle`'s own
 * contract (src/contracts/handles.ts) exists to rule out even for these
 * bulk-stream paths. See node-fs-adapter-open.test.ts's "writable() with no
 * opts starts at 0" for the regression this guards.
 *
 * `destroy`'s teardown is CONDITIONAL ON THE CLOSE REASON, mirroring
 * node-adapters.ts's `destroySocket` (A84): 'closed'/'sessionEnded' let any
 * still-queued `writable()` stream drain before the fd is released;
 * 'revoked'/'aborted'/'failed' discard it. Unlike a TCP socket there is no
 * remote peer that can stall a drain forever -- a local Node WriteStream
 * drains to the OS's own write() syscall, bounded by disk I/O, never by
 * another party's willingness to read -- so this deliberately does NOT
 * reuse `destroySocket`'s CLOSE_DRAIN_TIMEOUT_MS; see README.md's design
 * notes for the full reasoning.
 */
export function openFile (path: string, flags: string): Promise<OpenedFile> {
  return openRegular(path, flags).then((handle) => {
    const fd = handle.fd
    // A handle opened to append names no position in any write, so the system puts each at the end, also with two
    // handles writing at once. Naming one is not enough: under O_APPEND macOS writes at the position, over what is
    // in the file, where Linux and Windows append.
    const appends = flags.startsWith('a')
    const liveWriteStreams = new Set<WriteStream>()
    const liveReadStreams = new Set<ReadStream>()
    // From here the descriptor's number may be another file's, so no stream is made on it again.
    let closing = false
    const closed = (): Error => fail('revoked', 'the file is closed')

    return {
      appends,
      read: async ({ position, length }) => {
        // Clamped to what the file can actually return, before allocating:
        // `FileHandle.read`'s own contract (contracts/handles.ts) already
        // promises a short read at EOF, so asking for fewer bytes than
        // `length` here changes nothing about what a caller may rely on --
        // it only stops a `length` far past the file's own size (a plain
        // number, no bytes of its own sent over IPC) from making the BROKER
        // allocate a buffer the file could never fill. A concurrent write
        // growing the file after this stat is a short read exactly as
        // permitted; one shrinking it is `handle.read`'s own EOF case.
        // A small one is allocated as it was asked: a look at the size costs as much as the read.
        const left = length <= SMALL_READ ? length : (await handle.stat()).size - position
        const clamped = Math.max(0, Math.min(length, left, LIMITS.fileReadBytes))
        const buffer = Buffer.alloc(clamped)
        const { bytesRead } = await handle.read({ buffer, position, length: clamped })
        // Same copy discipline as readFile above -- see that method's own
        // comment. `subarray` is a view; wrapping it in `new Uint8Array(...)`
        // is what actually copies it into its own backing buffer.
        return new Uint8Array(buffer.subarray(0, bytesRead))
      },
      write: async ({ position, data }) => {
        const { bytesWritten } = await handle.write(data, 0, data.length, appends ? null : position)
        return bytesWritten
      },
      readable: (opts) => {
        if (closing) return new ReadableStream<Uint8Array>({ start (controller) { controller.error(closed()) } })
        const start = opts?.start ?? 0
        // contracts/handles.ts's own doc: "[start, end)" -- EXCLUSIVE of end.
        // Node's own `end` option on createReadStream is INCLUSIVE, so it is
        // translated here rather than passed through; an empty range (end
        // at or before start) is answered directly, since Node has no clean
        // way to ask a ReadStream for zero bytes.
        if (opts?.end !== undefined && opts.end <= start) {
          return new ReadableStream<Uint8Array>({ start (controller) { controller.close() } })
        }
        const nodeStream = createReadStream(path, { fd, start, end: opts?.end === undefined ? undefined : opts.end - 1, autoClose: false, fs: LENT })
        // Same reasoning as writable()'s own 'error' listener just below --
        // a reader.cancel() (or this handle's own destroy()) can destroy the
        // raw stream abruptly, and a zero-listener 'error' event is fatal to
        // the whole process, not merely to this read.
        nodeStream.on('error', () => {})
        liveReadStreams.add(nodeStream)
        nodeStream.once('close', () => { liveReadStreams.delete(nodeStream) })
        return Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>
      },
      writable: (opts) => {
        if (closing) return new WritableStream<Uint8Array>({ start (controller) { controller.error(closed()) } })
        const nodeStream = createWriteStream(path, { fd, start: appends ? undefined : opts?.start ?? 0, autoClose: false, fs: LENT })
        // REQUIRED, not decoration: `destroy()` below calls `stream.destroy()`
        // directly on the RAW stream for an abrupt reason, bypassing
        // `Writable.toWeb`'s own graceful-close bookkeeping -- its internal
        // `end-of-stream` listener then raises ERR_STREAM_PREMATURE_CLOSE as
        // a real 'error' event on THIS stream. An EventEmitter with zero
        // 'error' listeners throws, which on this path crashes the whole
        // Electron main process. The WHATWG side still reports the failure
        // correctly through its own writer promise regardless -- this
        // listener only stops the raw duplicate from being fatal.
        nodeStream.on('error', () => {})
        liveWriteStreams.add(nodeStream)
        nodeStream.once('close', () => { liveWriteStreams.delete(nodeStream) })
        const web = Writable.toWeb(nodeStream) as WritableStream<Uint8Array>
        // TWO SEPARATE escapes from the same premature close, both found
        // running the full suite, neither covered by the raw stream's own
        // 'error' listener above because both live on DIFFERENT promises
        // that Writable.toWeb creates internally:
        //   1. `writer.closed`/`writer.ready` settle when the wrapped
        //      stream errors -- unhandled if the caller never observes them.
        //   2. Each individual `writer.write(chunk)` call has its OWN
        //      promise, tied to that one queued write, which is what
        //      abrupt teardown actually needs to interrupt (a graceful
        //      `writer.abort()` waits for an in-flight write instead of
        //      cutting it off -- confirmed directly: it lets the whole
        //      chunk land, which is wrong for 'revoked'/'aborted'). So the
        //      write MUST be interrupted via the raw stream's `destroy()`
        //      below, which leaves this exact promise to reject on its own.
        // getWriter() is wrapped, not called here, because acquiring the
        // writer eagerly and holding it would lock the stream before the
        // caller ever gets a chance to -- this only observes whichever
        // writer the caller ends up creating, attaching a silent handler
        // alongside (never instead of) whatever the caller itself attaches,
        // so a caller that DOES check write()'s result still sees it.
        const getWriter = web.getWriter.bind(web)
        web.getWriter = () => {
          const writer = getWriter()
          writer.closed.catch(() => {})
          writer.ready.catch(() => {})
          const write = writer.write.bind(writer)
          writer.write = (chunk) => {
            const result = write(chunk)
            result.catch(() => {})
            return result
          }
          return writer
        }
        return web
      },
      stat: async () => {
        const s = await handle.stat()
        return { size: s.size, isFile: s.isFile(), isDirectory: s.isDirectory(), mtimeMs: s.mtimeMs, mode: modeOf(s) }
      },
      unlinked: () => {
        if (closing) return undefined
        const s = fstatSync(fd, { bigint: true })
        return s.nlink === 0n ? { id: `${String(s.dev)}:${String(s.ino)}`, size: Number(s.size) } : undefined
      },
      truncate: async (length) => { await handle.truncate(length) },
      sync: async () => { await handle.sync() },
      destroy: async (reason: CloseReason) => {
        closing = true
        const flush = reason === 'closed' || reason === 'sessionEnded'
        const writes = Array.from(liveWriteStreams)
        await Promise.all([
          ...writes.map(async (stream) => {
            if (flush) await new Promise<void>((resolve) => { stream.end(() => { resolve() }) })
            await letGo(stream)
          }),
          ...Array.from(liveReadStreams, letGo)
        ])
        await handle.close()
      }
    }
  })
}

