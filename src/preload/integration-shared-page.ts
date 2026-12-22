// The half of the preload of a page that runs hosts as Workers, with no Electron in it: it starts a Worker on main's word, ends it on main's word, and
// passes on what the Worker says of itself. It never reads a member's channel: the port goes from main to the Worker whole.
import { createHostConsoleLimit } from '../main/integration-host/host-console.js'
import { SHARED_WORKER_PATH, readWorkerSays } from '../main/integration-host/shared-wire.js'
import type { PageSays, SharedStart, WorkerSays } from '../main/integration-host/shared-wire.js'
import type { WorkerStart } from './integration-worker-boot.js'

export interface PageWorker {
  onmessage: ((event: { readonly data: unknown }) => void) | null
  onerror: ((event: { readonly message?: unknown, preventDefault?: () => void }) => void) | null
  postMessage: (message: WorkerStart, transfer: unknown[]) => void
  terminate: () => void
}

export interface SharedPageDeps {
  readonly makeWorker: (url: string) => PageWorker
  readonly report: (message: PageSays) => void
  /** The value a test run holds for the package named, in a test build; undefined otherwise. */
  readonly testValueOf: (packageName: string) => Readonly<Record<string, string>> | undefined
}

export interface SharedPage {
  readonly start: (start: SharedStart, port: unknown) => void
  readonly end: (id: number) => void
}

export function createSharedPage (deps: SharedPageDeps): SharedPage {
  const workers = new Map<number, PageWorker>()
  const end = (id: number): void => {
    workers.get(id)?.terminate()
    workers.delete(id)
  }
  return {
    end,
    start: ({ id, script, provides, packageName }, port) => {
      if (workers.has(id)) return
      let up = false
      const say = (message: WorkerSays): void => { deps.report({ ...message, id }) }
      const lines = createHostConsoleLimit((message, level) => { say({ kind: 'console', level, message }) })
      const fail = (reason: string): void => {
        end(id)
        say({ kind: 'failed', reason })
      }
      try {
        const worker = deps.makeWorker(SHARED_WORKER_PATH)
        workers.set(id, worker)
        worker.onmessage = (event) => {
          const heard = readWorkerSays(event.data)
          if (heard === undefined) return
          if (heard.kind === 'console') lines(heard.message, heard.level)
          else if (heard.kind === 'failed') fail(heard.reason)
          else if (!up) { up = true; say(heard) }
        }
        worker.onerror = (event) => {
          event.preventDefault?.()
          // After `up` an error is one of the script's, which the Worker has written itself; before it, the Worker never came.
          if (!up) fail(typeof event.message === 'string' && event.message !== '' ? event.message : 'its Worker did not start')
        }
        const testValue = packageName === undefined ? undefined : deps.testValueOf(packageName)
        worker.postMessage({ script, provides, ...(testValue === undefined ? {} : { testValue }) }, [port])
      } catch (error) {
        fail(String(error))
      }
    }
  }
}
