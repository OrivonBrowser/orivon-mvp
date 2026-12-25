// The app's /thread.js for ./node-worker-runtime-entry.ts. `outer` makes a thread of its own and, in the same turn,
// waits for it on shared memory; `inner` is that thread.
import { Worker, parentPort, workerData } from 'node:worker_threads'

const data = workerData as { mode: 'answer' | 'outer' | 'inner', flag?: Int32Array }

if (data.mode === 'inner') {
  const flag = data.flag as Int32Array
  Atomics.store(flag, 0, 1)
  Atomics.notify(flag, 0)
} else if (data.mode === 'outer') {
  const flag = new Int32Array(new SharedArrayBuffer(4))
  const inner = new Worker('/thread.js', { workerData: { mode: 'inner', flag } })
  const answer = Atomics.wait(flag, 0, 0, 15_000)
  parentPort?.postMessage({ answer, seen: Atomics.load(flag, 0) })
  inner.on('error', (error: Error) => { parentPort?.postMessage({ error: error.message }) })
} else {
  parentPort?.postMessage('answered')
}
