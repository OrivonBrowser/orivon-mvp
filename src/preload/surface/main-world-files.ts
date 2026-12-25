// The page's file, directory, folder-watch and web-context objects, plain proxied closures with no port. SERIALISED into the main
// world: it takes what it needs from the shared slot (./main-world-errors.ts makes it).

import type {
  MainWorldBridge, MainWorldDirectory, MainWorldDirectoryBridge, MainWorldFile, MainWorldWatchBridge, MainWorldWebContextBridge, OrivonLimits,
  SurfaceBuilders
} from './main-world-bridges.js'

// Type-only: the builders name the bridge's methods in their signatures and never receive it.
declare const bridge: MainWorldBridge

export function installSurfaceFiles (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { toOrivonError, callRevived, pageClosed } = builders

  /** `fsOpen`'s counterpart to `buildSocket`/`buildUdpSocket` -- request/reply round trips, no port; each nested closure needs its own `callRevived` since any one can reject independently. */
  function buildFile (f: Awaited<ReturnType<typeof bridge.fsOpen>>): MainWorldFile {
    const read = async (opts: { position: number, length: number }): Promise<Uint8Array> => await callRevived(f.read(opts))
    const write = async (opts: { position: number, data: Uint8Array }): Promise<number> => await callRevived(f.write(opts))
    // The streams are positional reads (1 MiB each) and writes (a chunk each) in a row, so they cost and are refused as those are. Neither closes the file.
    const readable = ({ start = 0, end = Infinity }: { start?: number, end?: number } = {}): ReadableStream<Uint8Array> => {
      let position = start
      return new ReadableStream<Uint8Array>({
        pull: async (controller) => {
          const length = Math.min(1024 * 1024, end - position)
          const bytes = length > 0 ? await read({ position, length }) : new Uint8Array(0)
          if (bytes.length === 0) controller.close()
          else { position += bytes.length; controller.enqueue(bytes) }
        }
      }, { highWaterMark: 0 })
    }
    const writable = ({ start = 0 }: { start?: number } = {}): WritableStream<Uint8Array> => {
      let position = start
      return new WritableStream<Uint8Array>({
        write: async (chunk) => {
          if (!(chunk instanceof Uint8Array)) throw toOrivonError('invalid', { message: 'orivon: a file stream writes Uint8Array chunks' })
          for (let done = 0, count = 0; done < chunk.length; done += count, position += count) {
            count = await write({ position, data: done === 0 ? chunk : chunk.subarray(done) })
            if (!(count > 0)) throw toOrivonError('internal', { message: 'orivon: a file write wrote nothing' })
          }
        }
      })
    }
    return Object.freeze({
      id: f.id, name: f.name, read, write, readable, writable,
      stat: async () => await callRevived(f.stat()),
      truncate: async (length: number) => { await callRevived(f.truncate(length)) },
      sync: async () => { await callRevived(f.sync()) },
      close: async () => { await callRevived(f.close()) }
    })
  }

  /** `buildFile`'s own web.openContext counterpart (ADR-0019) -- `closed` is already live by the time it crosses here (surface/web.ts's watchClose), so `pageClosed` is all it needs, same as `s.closed` in `buildSocket`. */
  function buildWebContext (w: Awaited<ReturnType<typeof bridge.webOpenContext>>): MainWorldWebContextBridge {
    return Object.freeze({
      id: w.id, origin: w.origin, closed: pageClosed(w.closed),
      evaluate: async (script: string, options?: { timeoutMs?: number }) => await callRevived(w.evaluate(script, options)),
      close: async () => { await callRevived(w.close()) }
    })
  }

  /** A `FolderWatch`: `changes` asks only when it is read (a zero high-water mark), so nothing is kept here for a page that does not read. */
  function buildWatch (w: MainWorldWatchBridge): unknown {
    let stream!: ReadableStreamDefaultController<unknown>
    const pull = async (): Promise<void> => {
      for (;;) {
        const news = await callRevived(w.next())
        for (const change of news.changes) stream.enqueue(Object.freeze({ kind: change.kind, path: change.path }))
        if (news.done) {
          if (news.code === undefined) stream.close()
          else stream.error(toOrivonError(news.code))
        }
        if (news.done || news.changes.length > 0) return
      }
    }
    const changes = new ReadableStream<unknown>({
      start (controller) { stream = controller },
      pull,
      cancel: async () => { await callRevived(w.close()) }
    }, { highWaterMark: 0 })
    return Object.freeze({
      id: w.id,
      changes,
      closed: pageClosed(w.closed),
      close: async () => {
        await callRevived(w.close())
        try { stream.close() } catch { /* already over */ }
      }
    })
  }

  /** `buildFile`'s own DirectoryHandle counterpart (A195) -- `open` reuses `buildFile` on whatever it resolves, so a folder-opened file gets the identical wrapped shape `orivon.fs.open()` itself would hand it. */
  function buildDirectory (d: MainWorldDirectoryBridge): MainWorldDirectory {
    return Object.freeze({
      id: d.id,
      readdir: async (path?: string, opts?: { kinds?: boolean }) => await callRevived(d.readdir(path, opts?.kinds === true)),
      rmdir: async (path: string) => { await callRevived(d.rmdir(path)) },
      stat: async (path?: string) => await callRevived(d.stat(path)),
      mkdir: async (path: string, opts?: { recursive?: boolean }) => { await callRevived(d.mkdir(path, opts)) },
      rm: async (path: string, opts?: { recursive?: boolean }) => { await callRevived(d.rm(path, opts)) },
      rename: async (from: string, to: string) => { await callRevived(d.rename(from, to)) },
      readFile: async (path: string) => await callRevived(d.readFile(path)),
      writeFile: async (path: string, data: Uint8Array) => { await callRevived(d.writeFile(path, data)) },
      watch: async (opts?: { path?: string, recursive?: boolean }) => buildWatch(await callRevived(d.watch(opts))),
      open: async (path: string, flags: string) => buildFile(await callRevived(d.open(path, flags))),
      close: async () => { await callRevived(d.close()) }
    })
  }

  builders.buildFile = buildFile
  builders.buildDirectory = buildDirectory
  builders.buildWebContext = buildWebContext
}
