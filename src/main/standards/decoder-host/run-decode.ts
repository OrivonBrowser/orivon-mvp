// One decode, run the way the host promises: the module's limits read first, then a worker thread of its own that
// instantiates it with no imports, writes the payload, calls the decode export and reads the facts back. A worker
// that outlasts the deadline is terminated, so a decoder that never returns costs 250 ms and nothing else.

import { Worker } from 'node:worker_threads'
import { checkWasmLimits } from '../../../standards/wasm-limits.js'
import { cleanFacts, DECODE_DEADLINE_MS } from './protocol.js'
import type { DecodeAnswer } from './protocol.js'

/** The most bytes of facts the worker reads back: 8 lines of 200 characters at 4 bytes each, and the breaks. */
const MAX_OUTPUT_BYTES = 8 * 200 * 4 + 8
/** The worker may take this long to come up before its deadline starts; past it the decode is abandoned. */
const START_GUARD_MS = 1_000
/** Pages of 64 KiB. */
const PAGE_BYTES = 65_536

// The worker reaches nothing but the module it was given: the module has no imports, so none of Node's reach is
// visible to it, and the worker's own heap is capped.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
async function run () {
  const { module: bytes, name, payload, maxBytes, maxOutput } = workerData
  const { instance } = await WebAssembly.instantiate(bytes, {})
  const { memory, alloc } = instance.exports
  const decode = instance.exports[name]
  if (!(memory instanceof WebAssembly.Memory) || typeof alloc !== 'function' || typeof decode !== 'function') throw new Error('missing export')
  const fits = (start, length) => Number.isSafeInteger(start) && start >= 0 && start + length <= memory.buffer.byteLength && memory.buffer.byteLength <= maxBytes
  const input = alloc(payload.length) >>> 0
  if (!fits(input, payload.length)) throw new Error('bad pointer')
  new Uint8Array(memory.buffer, input, payload.length).set(payload)
  const output = decode(input, payload.length) >>> 0
  if (!fits(output, 4)) throw new Error('bad pointer')
  const length = new DataView(memory.buffer).getUint32(output, true)
  if (length > maxOutput || !fits(output + 4, length)) throw new Error('bad output')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(memory.buffer, output + 4, length))
  parentPort.postMessage(text)
}
run().catch(() => { parentPort.postMessage(null) })
`

export interface DecodeJob {
  readonly module: Uint8Array
  readonly export: string
  readonly payload: Uint8Array
}

/** Runs `job` and answers the cleaned facts, or why there are none. Never throws. A caller that is not the browser's decoder host (a test) may name other bounds. */
export async function runDecode (job: DecodeJob, deadlineMs: number = DECODE_DEADLINE_MS, startGuardMs: number = START_GUARD_MS): Promise<DecodeAnswer> {
  const limits = checkWasmLimits(job.module)
  if (!limits.ok) return { ok: false, reason: 'invalid' }
  return await new Promise<DecodeAnswer>((resolve) => {
    let settled = false
    let deadline: ReturnType<typeof setTimeout> | undefined
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      env: {},
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 1 },
      workerData: { module: job.module, name: job.export, payload: job.payload, maxBytes: limits.maxPages * PAGE_BYTES, maxOutput: MAX_OUTPUT_BYTES }
    })
    const settle = (answer: DecodeAnswer): void => {
      if (settled) return
      settled = true
      clearTimeout(guard)
      if (deadline !== undefined) clearTimeout(deadline)
      void worker.terminate()
      resolve(answer)
    }
    const guard = setTimeout(() => { settle({ ok: false, reason: 'busy' }) }, startGuardMs)
    worker.on('online', () => {
      clearTimeout(guard)
      deadline = setTimeout(() => { settle({ ok: false, reason: 'timeout' }) }, deadlineMs)
    })
    worker.on('message', (text: unknown) => {
      if (typeof text !== 'string') { settle({ ok: false, reason: 'invalid' }); return }
      const lines = cleanFacts(text)
      settle(lines.length === 0 ? { ok: false, reason: 'invalid' } : { ok: true, lines })
    })
    worker.on('error', () => { settle({ ok: false, reason: 'invalid' }) })
    worker.on('exit', () => { settle({ ok: false, reason: 'invalid' }) })
  })
}
