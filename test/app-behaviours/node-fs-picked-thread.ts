// The `worker_threads` thread of node-fs-picked-entry.ts.

import { parentPort } from 'worker_threads'
import { errors, heard, use } from './node-fs-picked-run.js'

parentPort?.on('message', (wanted: { root?: string }) => {
  if (wanted.root === undefined) { parentPort?.postMessage({ heard, errors }); return }
  use(wanted.root, 'thread').then((used) => { parentPort?.postMessage(used) }, (error: Error) => { parentPort?.postMessage({ failed: String(error) }) })
})
