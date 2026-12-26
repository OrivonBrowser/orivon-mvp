// Opening a PKCS#12 bundle, or a key encrypted under a passphrase, costs time that follows the iteration count inside the
// file and not its size (a million rounds take 0.07 to 0.4 s by how the bundle is protected, and the count goes to 2^31),
// and `node:tls` does it synchronously. On the broker's own thread that freezes every tab (security-model.md T11d). So
// those credentials are opened once, here, on a worker thread under a deadline, before the main thread ever loads them:
// an app's bundle that takes longer is refused, and one that loads in time costs the main thread about what it cost the
// worker, which is charged to a budget shared by every caller (a bundle just under the deadline cannot be fed in a stream).
//
// TERMINATING A WORKER DOES NOT STOP A DERIVATION: `worker.terminate()` returns once the native call does (measured, a
// 3 s derivation ran to its end after a terminate at 0.3 s, and the process cannot exit before it ends). The thread
// therefore keeps its core until then, and counts here until it exits, so a stream of costly bundles cannot start
// threads without bound. DESIGN.md says why.
//
// NO `electron` IMPORT, like every file here.

import { createPrivateKey, X509Certificate } from 'node:crypto'
import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads'
import type { MessagePort } from 'node:worker_threads'
import { fail } from '../errors.js'

/** What the main thread may spend opening one app's credentials, at most. PROVISIONAL: a guess at what a person's real bundle needs several times over. */
export const CREDENTIAL_PROBE_MS = 250

/**
 * The main thread's time that credentials needing a derivation may take in all, as a bucket: it holds `MAIN_THREAD_BUDGET_MS`,
 * each bundle that loaded takes what its derivation took, and it refills at `MAIN_THREAD_REFILL_MS_PER_SECOND` (a tenth
 * of every second). A person's own bundle costs a few milliseconds; the bucket is what stops bundles that each fit under
 * `CREDENTIAL_PROBE_MS` keeping the thread busy. PROVISIONAL, with the deadline.
 */
export const MAIN_THREAD_BUDGET_MS = 500
export const MAIN_THREAD_REFILL_MS_PER_SECOND = 100

/** Workers opening credentials at once, those the deadline stopped waiting for included. PROVISIONAL: one app's use is one, and each runaway keeps a core busy until its derivation ends. */
export const MAX_CONCURRENT_PROBES = 2

/** A worker that never reports that it is ready: the deadline counts from that report, so this is the other bound. */
const START_GUARD_MS = 5_000
/**
 * The largest RSA key a handshake may sign with: its cost grows with the cube of the size and falls on the broker's thread
 * at every connection. Above what certificate authorities issue.
 */
export const MAX_TLS_KEY_BITS = 8192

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
const { X509Certificate } = require('node:crypto')
const { options, port } = workerData
port.postMessage({ ready: true })
const begun = performance.now()
try {
  const context = createSecureContext(options)
  const ms = performance.now() - begun
  let keyBits
  try {
    keyBits = new X509Certificate(context.context.getCertificate()).publicKey.asymmetricKeyDetails.modulusLength
  } catch {}
  port.postMessage({ loads: true, ms, keyBits })
} catch (error) {
  port.postMessage({ loads: false, code: error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : undefined })
}
`

let live = 0
let spendable = MAIN_THREAD_BUDGET_MS
let spendableAt = performance.now()

/** The budget's balance now: what it held, refilled for the time since. */
function budgetNow (): number {
  const now = performance.now()
  spendable = Math.min(MAIN_THREAD_BUDGET_MS, spendable + (now - spendableAt) * MAIN_THREAD_REFILL_MS_PER_SECOND / 1000)
  spendableAt = now
  return spendable
}

/** Fills the budget again. For tests, which would otherwise carry one test's spending into the next. */
export function resetProbeBudget (): void {
  spendable = MAIN_THREAD_BUDGET_MS
  spendableAt = performance.now()
}

/** How many workers are open now, those a deadline stopped waiting for included. For tests, which wait for them to end. */
export function probesRunning (): number {
  return live
}

function isReady (message: unknown): boolean {
  return typeof message === 'object' && message !== null && (message as { ready?: unknown }).ready === true
}

/** The worker's answer, past any `ready` still queued before it; undefined when there is none yet. */
function waitingAnswer (port: MessagePort): unknown {
  for (;;) {
    const next = receiveMessageOnPort(port)
    if (next === undefined) return undefined
    if (!isReady(next.message)) return next.message
  }
}

/** What the worker's derivation took, or the whole deadline when it did not say. */
function derivationMs (message: unknown, deadlineMs: number): number {
  const { ms } = (typeof message === 'object' && message !== null ? message : {}) as { ms?: unknown }
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : deadlineMs
}

function probeOf (message: unknown): Probe & { readonly keyBits?: number | undefined } {
  const { loads, code, keyBits } = (typeof message === 'object' && message !== null ? message : {}) as { loads?: unknown, code?: unknown, keyBits?: unknown }
  if (loads === true) return { loads: true, keyBits: typeof keyBits === 'number' ? keyBits : undefined }
  return { loads: false, code: typeof code === 'string' && ERROR_CODE.test(code) ? code : undefined }
}

/** The size of the key in PEM `cert` or unencrypted `key`; undefined for one with none, or unreadable, which loading reports. */
function pemKeyBits (credentials: Credentials): number {
  const bitsOf = (read: () => { asymmetricKeyDetails?: { modulusLength?: number } | undefined }): number => {
    try { return read().asymmetricKeyDetails?.modulusLength ?? 0 } catch { return 0 }
  }
  const { cert, key, passphrase } = credentials
  return Math.max(
    cert === undefined ? 0 : bitsOf(() => new X509Certificate(cert).publicKey),
    key === undefined || passphrase !== undefined ? 0 : bitsOf(() => createPrivateKey(key)))
}

function refuseLargeKey (bits: number, option: string, max: number): void {
  if (bits > max) throw fail('invalid', `${option} holds a key over ${String(max)} bits`)
}

/**
 * Opens `credentials` on a worker thread, once, with `createSecureContext` and the same options the main thread will use.
 * Resolves what the worker found when it finished in time, rejects `'invalid'` naming `pfx` or `key` when it did not, and
 * `'limit'` when `MAX_CONCURRENT_PROBES` workers are already deriving or the main thread's budget is spent. Credentials that
 * need no derivation resolve at once. Either way a key over `MAX_TLS_KEY_BITS` rejects `'invalid'`.
 */
export async function probeCredentials (credentials: Credentials, tuning: { readonly deadlineMs?: number, readonly maxKeyBits?: number } = {}): Promise<Probe> {
  const maxKeyBits = tuning.maxKeyBits ?? MAX_TLS_KEY_BITS
  refuseLargeKey(pemKeyBits(credentials), credentials.cert === undefined ? 'key' : 'cert', maxKeyBits)
  if (!needsKeyDerivation(credentials)) return { loads: true }
  if (live >= MAX_CONCURRENT_PROBES) throw fail('limit', 'too many TLS credentials are being opened at once; wait and retry')
  if (budgetNow() <= 0) throw fail('limit', 'TLS credentials are being opened too often; wait and retry')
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

  const probed = await new Promise<Probe & { readonly keyBits?: number | undefined }>((resolve, reject) => {
    let finished = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const settle = (outcome: () => void): void => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      port1.close()
      outcome()
    }
    const answer = (message: unknown): void => {
      const probe = probeOf(message)
      // What the worker spent is what the main thread is about to: taken from the budget, which may go below nothing once.
      if (probe.loads) spendable = budgetNow() - derivationMs(message, deadlineMs)
      settle(() => { resolve(probe) })
    }
    const stop = (): void => { void worker.terminate() } // orivon:floating-ok -- `terminate` resolves once the thread ends and never rejects
    timer = setTimeout(() => {
      settle(() => { reject(fail('internal', 'the TLS credential check did not start')) })
      stop()
    }, START_GUARD_MS)
    port1.on('message', (message) => {
      if (!isReady(message)) { answer(message); stop(); return }
      // The deadline counts from here, past the worker's start and its loading of `node:tls`: neither is the credentials' cost.
      if (finished) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        // A busy main thread runs this timer before it reads a message that already arrived: look first.
        const late = waitingAnswer(port1)
        if (late !== undefined) answer(late)
        else settle(() => { reject(fail('invalid', `${option} is too costly to decrypt`)) })
        stop()
      }, deadlineMs)
    })
    worker.once('error', () => { settle(() => { reject(fail('internal', 'the TLS credential check failed to run')) }) })
    worker.once('exit', () => {
      if (finished) return
      const last = waitingAnswer(port1)
      if (last !== undefined) answer(last)
      else settle(() => { reject(fail('internal', 'the TLS credential check ended without an answer')) })
    })
  })
  if (!probed.loads) return probed
  refuseLargeKey(probed.keyBits ?? 0, option, maxKeyBits)
  return { loads: true }
}
