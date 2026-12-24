// The `worker_threads` thread of node-net-chosen-entry.ts.

import { parentPort } from 'worker_threads'
import { reset, type Kind } from './node-net-chosen-run.js'

parentPort?.on('message', (wanted: { kind: Kind, port: number }) => {
  reset(wanted.kind, wanted.port).then((outcome) => { parentPort?.postMessage(outcome) }, (error: unknown) => { parentPort?.postMessage(String(error)) })
})
