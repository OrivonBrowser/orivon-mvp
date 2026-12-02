// Opening a PKCS#12 bundle, or a key encrypted under a passphrase, costs time that follows the iteration count inside the
// file and not its size (2.4 KB took 0.55 s at 8.4 million rounds, and the count goes to 2^31), and `node:tls` does it
// synchronously. On the broker's own thread that freezes every tab (security-model.md T11d). So those credentials are
// opened once, here, on a worker thread under a deadline, before the main thread ever loads them: an app's bundle that
// takes longer is refused, and one that loads in time costs the main thread no more than the deadline.
//
// TERMINATING A WORKER DOES NOT STOP A DERIVATION: `worker.terminate()` returns once the native call does (measured, a
// 3 s derivation ran to its end after a terminate at 0.3 s). The thread therefore keeps its core until then, and counts
// here until it exits, so a stream of costly bundles cannot start threads without bound. DESIGN.md says why.
//
// NO `electron` IMPORT, like every file here.

import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads'
import { fail } from '../errors.js'

/** What the main thread may spend opening one app's credentials, at most, plus the worker's start. PROVISIONAL: a guess at what a person's real bundle needs several times over. */
export const CREDENTIAL_PROBE_MS = 250

/** Workers opening credentials at once, those the deadline stopped waiting for included. PROVISIONAL: one app's use is one, and each runaway keeps a core busy until its derivation ends. */
export const MAX_CONCURRENT_PROBES = 2

/** A worker that never reports that it started: the deadline counts from the start, so this is the other bound. */
const START_GUARD_MS = 5_000
const ERROR_CODE = /^[A-Za-z0-9_]{1,64}$/

/** The credential options of a listener or a dial, as `tls.createSecureContext` takes them. */
export interface Credentials {
  readonly cert?: string
  readonly key?: string
  readonly pfx?: Uint8Array
  readonly passphrase?: string
  readonly ca?: string | readonly string[]
}

export type Probe =
  | { readonly loads: true }
  /** The runtime's own code for why they cannot be opened, as the main thread would have met it. */
  | { readonly loads: false, readonly code: string | undefined }

/** Whether opening `credentials` runs a key derivation, which is where the cost follows the file's own iteration count. */
export function needsKeyDerivation (credentials: Credentials): boolean {
  return credentials.pfx !== undefined || (credentials.key !== undefined && credentials.passphrase !== undefined)
}

const WORKER_SOURCE = `
const { workerData } = require('node:worker_threads')
const { createSecureContext } = require('node:tls')
const { options, port } = workerData
try {
  createSecureContext(options)
  port.postMessage({ loads: true })
} catch (error) {
  port.postMessage({ loads: false, code: error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : undefined })
}
`

let live = 0

/** How many workers are open now, those a deadline stopped waiting for included. For tests, which wait for them to end. */
export function probesRunning (): number {
  return live
}

function probeOf (message: unknown): Probe {
  const { loads, code } = (typeof message === 'object' && message !== null ? message : {}) as { loads?: unknown, code?: unknown }
  if (loads === true) return { loads: true }
  return { loads: false, code: typeof code === 'string' && ERROR_CODE.test(code) ? code : undefined }
}

/**
 * Opens `credentials` on a worker thread, once, with `createSecureContext` and the same options the main thread will use.
 * Resolves what the worker found when it finished in time, rejects `'invalid'` naming `pfx` or `key` when it did not, and
 * `'limit'` when `MAX_CONCURRENT_PROBES` workers are already deriving. Credentials that need no derivation resolve at once.
 */
export async function probeCredentials (credentials: Credentials, tuning: { readonly deadlineMs?: number } = {}): Promise<Probe> {
  if (!needsKeyDerivation(credentials)) return { loads: true }
  if (live >= MAX_CONCURRENT_PROBES) throw fail('limit', 'too many TLS credentials are being opened at once; wait and retry')
  const deadlineMs = tuning.deadlineMs ?? CREDENTIAL_PROBE_MS
  const option = credentials.pfx === undefined ? 'key' : 'pfx'
  const { port1, port2 } = new MessageChannel()
  const options = {
    ...(credentials.cert === undefined ? {} : { cert: credentials.cert }),
    ...(credentials.key === undefined ? {} : { key: credentials.key }),
    // Its own bytes: a clone of a view carries the whole buffer under it.
    ...(credentials.pfx === undefined ? {} : { pfx: new Uint8Array(credentials.pfx) }),
    ...(credentials.passphrase === undefined ? {} : { passphrase: credentials.passphrase }),
    ...(credentials.ca === undefined ? {} : { ca: typeof credentials.ca === 'string' ? credentials.ca : [...credentials.ca] })
  }
  let worker: Worker
  try {
    worker = new Worker(WORKER_SOURCE, { eval: true, name: 'orivon credential check', workerData: { options, port: port2 }, transferList: [port2] })
  } catch {
    port1.close()
    throw fail('internal', 'the TLS credential check could not start')
  }
  live += 1
  worker.once('exit', () => { live -= 1 })

  return await new Promise<Probe>((resolve, reject) => {
    let finished = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const settle = (outcome: () => void): void => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      port1.close()
      outcome()
    }
    const answer = (message: unknown): void => { settle(() => { resolve(probeOf(message)) }) }
    timer = setTimeout(() => { settle(() => { reject(fail('internal', 'the TLS credential check did not start')) }) }, START_GUARD_MS)
    port1.on('message', (message) => { answer(message); void worker.terminate() }) // orivon:floating-ok -- `terminate` resolves once the thread ends and never rejects
    // The deadline counts from the worker's own start, so a slow start is not charged to the credentials.
    worker.once('online', () => {
      if (finished) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        // A busy main thread runs this timer before it reads a message that already arrived: look first.
        const late = receiveMessageOnPort(port1)
        if (late !== undefined) answer(late.message)
        else settle(() => { reject(fail('invalid', `${option} is too costly to decrypt`)) })
        void worker.terminate() // orivon:floating-ok -- `terminate` resolves once the thread ends and never rejects
      }, deadlineMs)
    })
    worker.once('error', () => { settle(() => { reject(fail('internal', 'the TLS credential check failed to run')) }) })
    worker.once('exit', () => {
      if (finished) return
      const last = receiveMessageOnPort(port1)
      if (last !== undefined) answer(last.message)
      else settle(() => { reject(fail('internal', 'the TLS credential check ended without an answer')) })
    })
  })
}
