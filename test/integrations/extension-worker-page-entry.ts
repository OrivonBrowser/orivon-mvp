// Bundled against the shim by ./e2e-use-extension-worker.test.ts as the Web3site's /page.js. The page starts its own Worker from a
// blob: address, as the shim starts a child, and serves the Worker's `orivon` over a port, so the spec can set what the page's
// Worker is handed beside what a Worker an extension starts on the same document is handed. It hands the spec a function that puts a
// request to its Worker, with the shape ./worker-use-worker-entry.ts answers.
import { serveOrivon } from '../../src/shim/worker/orivon-server.js'
import type { WorkerAsk, WorkerReply } from './worker-use-worker-entry.js'

const waiting = new Map<number, (reply: WorkerReply) => void>()

async function startWorker (): Promise<Worker> {
  const source = await (await fetch('/worker.js')).text()
  const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })))
  const channel = new MessageChannel()
  serveOrivon(channel.port1, (window as unknown as { orivon: object }).orivon)
  worker.postMessage({ orivon: channel.port2 }, [channel.port2])
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    waiting.get(event.data.id)?.(event.data)
    waiting.delete(event.data.id)
  }
  worker.onerror = () => { for (const [id, resolve] of waiting) resolve({ id, error: 'worker error' }) }
  return worker
}

const started = startWorker()
let nextId = 1
const send = async (request: WorkerAsk): Promise<WorkerReply> => {
  const worker = await started
  return await new Promise((resolve) => {
    const id = nextId++
    waiting.set(id, resolve)
    worker.postMessage({ ...request, id })
  })
}
;(window as unknown as { __workerUse: { send: typeof send } }).__workerUse = { send }
