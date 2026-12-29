// Node verifies a server against the list compiled into it; Chromium also trusts the roots the operating system holds,
// so a program that inspects HTTPS leaves ordinary sites open and refuses every connection Orivon makes with Node. A
// process that makes such connections trusts both lists. The store is read once, on a thread of its own: reading it is
// synchronous, and on a large store slow. Nothing about how a certificate is verified changes.

import { createSecureContext, getCACertificates, setDefaultCACertificates } from 'node:tls'
import type { SecureContext } from 'node:tls'
import { Worker } from 'node:worker_threads'

/** How long a caller waits for the store; a read that ends later still counts for the callers after it. */
export const ROOTS_WAIT_MS = 5_000

/** Posts the system store's roots that are not in the list Node already trusts. */
const READER = `
const { getCACertificates } = require('node:tls')
const { parentPort } = require('node:worker_threads')
const body = (pem) => pem.replace(/-----[^-]+-----|\\s/g, '')
const known = new Set(getCACertificates('default').map(body))
parentPort.postMessage(getCACertificates('system').filter((pem) => !known.has(body(pem))))
`

/** The read itself; none when the runtime cannot read the store. */
async function readStore (): Promise<readonly string[]> {
  return await new Promise((resolve, reject) => {
    const worker = new Worker(READER, { eval: true, name: 'orivon system roots' })
    worker.once('message', resolve)
    worker.once('error', reject)
    // After a message this settles nothing.
    worker.once('exit', () => { resolve([]) })
    worker.unref()
  })
}

export interface SystemRoots {
  /** The roots the system trusts and Node's list lacks, as PEM; none when they could not be read in time. */
  readonly extra: () => Promise<readonly string[]>
  /** How many those are, without waiting: null while the store is still being read. Asking starts the read. */
  readonly count: () => number | null
  /** Makes this thread's connections (`tls`, `https` and `fetch`) trust them as well, and returns them. A read that outlasts the wait is applied when it ends. */
  readonly trust: () => Promise<readonly string[]>
  /** For one connection in a process whose default stays Node's list: undefined when the system adds nothing. */
  readonly context: () => Promise<SecureContext | undefined>
}

export function createSystemRoots (read: () => Promise<readonly string[]> = readStore, waitMs: number = ROOTS_WAIT_MS): SystemRoots {
  let reading: Promise<readonly string[]> | undefined
  let trusted: Promise<readonly string[]> | undefined
  let context: { readonly of: readonly string[], readonly made: SecureContext } | undefined
  let found: number | null = null
  const all = async (): Promise<readonly string[]> => {
    reading ??= read().catch((error: unknown) => {
      console.warn('[system-roots] the system\'s certificate store could not be read:', error)
      return []
    }).then((extra) => {
      found = extra.length
      return extra
    })
    return await reading
  }
  const inTime = async (roots: Promise<readonly string[]>): Promise<readonly string[]> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<readonly string[]>((resolve) => { timer = setTimeout(() => { resolve([]) }, waitMs) })
    try {
      return await Promise.race([roots, late])
    } finally {
      clearTimeout(timer)
    }
  }
  const withBundled = (extra: readonly string[]): string[] => [...getCACertificates('default'), ...extra]
  return {
    extra: async () => await inTime(all()),
    count: () => {
      void all() // orivon:floating-ok -- the read catches its own failure and answers no roots
      return found
    },
    trust: async () => {
      trusted ??= all().then((extra) => {
        if (extra.length > 0) setDefaultCACertificates(withBundled(extra))
        return extra
      })
      return await inTime(trusted)
    },
    context: async () => {
      const extra = await inTime(all())
      if (extra.length === 0) return undefined
      // The runtime hands out one list until its default is set again: a context made from an earlier one trusts what is no longer trusted.
      const bundled = getCACertificates('default')
      if (context?.of !== bundled) context = { of: bundled, made: createSecureContext({ ca: withBundled(extra) }) }
      return context.made
    }
  }
}

/** This process's one reading of the store. */
export const systemRoots = createSystemRoots()
