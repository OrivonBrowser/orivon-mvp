// The page's script of ./e2e-app-node-crypto-families.test.ts: the calls on the page, in a web Worker and in a
// `worker_threads` thread.
import { Worker } from 'worker_threads'
import { run, type Input } from './node-crypto-families-run.js'

;(window as unknown as { probe: unknown }).probe = {
  page: (input: Input) => run(input),
  worker: async (input: Input) => await new Promise((resolve, reject) => {
    const worker = new window.Worker('/worker.js')
    worker.onmessage = (event) => { resolve(event.data); worker.terminate() }
    worker.onerror = (event) => { reject(new Error(event.message)) }
    worker.postMessage(input)
  }),
  thread: async (input: Input) => await new Promise((resolve, reject) => {
    const thread = new Worker('/thread.js')
    thread.once('message', (value: unknown) => { resolve(value); void thread.terminate() })
    thread.once('error', reject)
    thread.postMessage(input)
  })
}
