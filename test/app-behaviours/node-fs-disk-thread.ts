// The `worker_threads` thread of node-fs-disk-entry.ts.

import { parentPort } from 'worker_threads'
import { observe, type Form } from './node-fs-disk-run.js'

parentPort?.on('message', (wanted: { form: Form, dir: string }) => {
  observe(wanted.form, wanted.dir).then((seen) => { parentPort?.postMessage(seen) }, (error: Error) => { parentPort?.postMessage({ failed: String(error) }) })
})
