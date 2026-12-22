// The hidden page's side of the build worker: it starts the worker when the first build needs it, hands it one build at a time, and stops it when a build
// takes longer than `MAX_BUILD_MS`. Everything about the worker itself is handed in (`spawn`), so the tests drive it with a worker of their own.
import { MAX_BUILD_MS } from './bounds.js'
import { parseBuildReply } from './protocol.js'
import type { BuildRequest, SiteFile } from './protocol.js'
import type { Problem } from './resolve.js'

/** The worker as the client sees it. */
export interface WorkerPort {
  readonly post: (message: BuildRequest) => void
  /** `heard` gets every message the worker sends; `broke` is called once if the worker fails (its script did not load, or it threw). */
  readonly listen: (heard: (data: unknown) => void, broke: () => void) => void
  /** Ends the worker at once, whatever it is doing. */
  readonly end: () => void
}

export type BuildResult =
  | { readonly kind: 'built', readonly outputs: readonly SiteFile[], readonly warnings: readonly string[] }
  | { readonly kind: 'failed', readonly problems: readonly Problem[] }
  | { readonly kind: 'time' }
  | { readonly kind: 'crashed' }

export interface BuildClient {
  /** Bundles `entry` of the site made of `files`. Builds run one after another. */
  readonly build: (entry: string, files: readonly SiteFile[]) => Promise<BuildResult>
}

interface Waiting {
  readonly id: number
  readonly settle: (result: BuildResult) => void
}

export function createBuildClient (spawn: () => WorkerPort, limitMs: number = MAX_BUILD_MS): BuildClient {
  let port: WorkerPort | undefined
  let waiting: Waiting | undefined
  let counter = 0
  let queue: Promise<unknown> = Promise.resolve()

  const stop = (): void => {
    const ending = port
    port = undefined
    ending?.end()
  }

  function start (): WorkerPort {
    const created = spawn()
    created.listen((data) => {
      const reply = parseBuildReply(data)
      if (reply === null || reply.id !== waiting?.id) return
      waiting.settle(reply.type === 'built' ? { kind: 'built', outputs: reply.outputs, warnings: reply.warnings } : { kind: 'failed', problems: reply.problems })
    }, () => {
      if (port === created) stop()
      waiting?.settle({ kind: 'crashed' })
    })
    port = created
    return created
  }

  const one = async (entry: string, files: readonly SiteFile[]): Promise<BuildResult> => await new Promise<BuildResult>((resolve) => {
    counter += 1
    const id = counter
    let timer: ReturnType<typeof setTimeout> | undefined
    const settle = (result: BuildResult): void => {
      if (waiting?.id !== id) return
      waiting = undefined
      clearTimeout(timer)
      resolve(result)
    }
    waiting = { id, settle }
    try {
      const worker = port ?? start()
      timer = setTimeout(() => { stop(); settle({ kind: 'time' }) }, limitMs)
      worker.post({ type: 'build', id, entry, files })
    } catch {
      stop()
      settle({ kind: 'crashed' })
    }
  })

  return {
    build: (entry, files) => {
      const run = queue.then(async () => await one(entry, files))
      queue = run.catch(() => {})
      return run
    }
  }
}
