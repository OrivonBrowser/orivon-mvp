// Bundled against the shim by ./e2e-use-worker.test.ts as the Web3site's /page.js. The page starts its Worker and serves the
// Worker's `orivon` over a port, as the shim does for a forked child, and hands the spec a function that puts a request to it.
import { serveOrivon } from '../../src/shim/worker/orivon-server.js'
import type { WorkerAsk, WorkerReply } from './worker-use-worker-entry.js'

const worker = new Worker('/worker.js')
const channel = new MessageChannel()
serveOrivon(channel.port1, (window as unknown as { orivon: object }).orivon)
worker.postMessage({ orivon: channel.port2 }, [channel.port2])

const waiting = new Map<number, (reply: WorkerReply) => void>()
worker.onmessage = (event: MessageEvent<WorkerReply>) => {
  waiting.get(event.data.id)?.(event.data)
  waiting.delete(event.data.id)
}
worker.onerror = () => { for (const [id, resolve] of waiting) resolve({ id, error: 'worker error' }) }

let nextId = 1
const send = async (request: WorkerAsk): Promise<WorkerReply> => await new Promise((resolve) => {
  const id = nextId++
  waiting.set(id, resolve)
  worker.postMessage({ ...request, id })
})
;(window as unknown as { __workerUse: { send: typeof send } }).__workerUse = { send }
