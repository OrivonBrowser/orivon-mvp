// The way of a read Orivon makes for a page, kept by the read itself through everything it waits for. Pages of one address may be open
// in a tunnel and directly at once, so an address cannot say how a read about it leaves: what the tabs show (`./tab-tunnel.ts`) answers
// only for a read that no page asked for. Durable: no Electron.

import { AsyncLocalStorage } from 'node:async_hooks'
import type { TunnelKind } from './route-state.js'

/** How the page a read is made for leaves: by that tunnel, or by the website's own way, whatever tunnel another tab shows it through. Nothing is read for a page whose way cannot be told. */
export type ReadWay = TunnelKind | 'own'

interface Reading {
  readonly way: ReadWay
  /** Whether the call the reads belong to goes on: all it reads then leaves by `way`. */
  running: boolean
  /** The origins whose reads leave by `way` when no call does, for what was left running. */
  readonly keeps: (origin: string) => boolean
}

const readings = new AsyncLocalStorage<Reading>()

/**
 * Runs `work` with everything it reads leaving by `way`, about whichever origin, until it settles: two of them at once keep each its own.
 * A read about `about` that it left running (a score that is slow to answer) stays in the tunnel; anything else follows the tabs again. No
 * `way` (a read for no page) changes nothing.
 */
export async function readingAs<T> (way: ReadWay | undefined, work: () => Promise<T>, about?: string | null): Promise<T> {
  if (way === undefined) return await work()
  const reading: Reading = { way, running: true, keeps: (origin) => way !== 'own' && origin === about }
  try {
    return await readings.run(reading, work)
  } finally {
    // After the steps already queued when it settled.
    setImmediate(() => { reading.running = false })
  }
}

/** Runs `work` with everything it reads about the origins `keeps` says leaving by `way`, for as long as anything it started goes on: a download that outlives the call that began it. */
export function keepingAs<T> (way: ReadWay | undefined, keeps: (origin: string) => boolean, work: () => T): T {
  return way === undefined ? work() : readings.run({ way, running: false, keeps }, work)
}

/** The way of the read about `origin` being made now, or undefined when no page asked for it. */
export function wayOfRead (origin: string): ReadWay | undefined {
  const reading = readings.getStore()
  return reading !== undefined && (reading.running || reading.keeps(origin)) ? reading.way : undefined
}
