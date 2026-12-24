// The `worker_threads` thread of ./node-crypto-families-run.ts: the same calls, on a thread the program starts as a
// Node program does.
import { parentPort } from 'worker_threads'
import { run, type Input } from './node-crypto-families-run.js'

parentPort?.on('message', (input: Input) => { parentPort?.postMessage(run(input)) })
