// The one place the hidden page starts a worker, and the only one: the script is the build worker the bundle carries, served from the agent's own origin like
// every file of the bundle. The page's tests name this file when they check that no other script of the bundle starts one.
import { BUILD_WORKER_PATH } from '../declaration.js'
import type { WorkerPort } from './client.js'

export function spawnBuildWorker (): WorkerPort {
  const worker = new Worker(BUILD_WORKER_PATH, { name: 'orivon-agent-build' })
  return {
    post: (message) => { worker.postMessage(message) },
    listen: (heard, broke) => {
      worker.onmessage = (event: MessageEvent<unknown>) => { heard(event.data) }
      worker.onerror = () => { broke() }
      worker.onmessageerror = () => { broke() }
    },
    end: () => { worker.terminate() }
  }
}
