// A computer whose clock is off from the chain's cannot start Helios. Behind,
// it refuses any update signed in a slot the local clock has not reached yet;
// ahead, it refuses a newest block more than 60 s older than the local clock.
// This file measures how far off the clock is, from the `Date` header of the
// servers the light client already talks to, and lends that lead (positive when
// the clock is behind, negative when ahead) to Helios alone. Nothing here
// weakens a proof: signatures are still checked, so a wrong clock cannot make
// Helios accept a forged header. A negative lead lets it take a newest block up
// to that much older than its 60 s bound, and only when a majority of the
// servers asked agree on the time. The worst a lie does is hand it older,
// validly signed data, as a stale server can.

import type { LightClientNetwork } from '../../../../protocols/verifier-host/chain-params.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'

/** Wall-clock time-zone mistakes are the common cause, and reach 14 hours either way. */
export const MAX_LEAD_MS = 24 * 60 * 60_000
/** Below this the clock is as right as a `Date` header can tell (it counts whole seconds). */
const MIN_LEAD_MS = 2_000
/** Servers whose clocks differ by more than this from each other are not a reference for anything. */
const MAX_SPREAD_MS = 30_000
/** Long enough for a tunnel's first request, which is slow to open. */
const PROBE_TIMEOUT_MS = 15_000

export interface ClockReading {
  /** The server's `Date` header, in ms since the epoch. */
  readonly serverMs: number
  /** The local clock when the request left and when its answer arrived. */
  readonly sentAt: number
  readonly receivedAt: number
}

/**
 * How far the local clock is behind the servers, in ms, negative when it is
 * ahead of them: 0 when they say it is right, `undefined` when they cannot be
 * taken as one answer (too few, or no majority of the `asked` servers agreeing
 * within 30 s, or a lead no mistake in a clock would explain). The middle of
 * the largest group that agrees, never one server's word, and a server that is
 * off by itself is left out.
 * `asked` counts the servers that were asked, not only those that answered,
 * so a few answers from servers of one operator cannot decide.
 */
export function clockLead (readings: readonly ClockReading[], asked: number = readings.length): number | undefined {
  if (readings.length < 2) return undefined
  // A `Date` header counts whole seconds, so the server's real time is half a second past it; the answer was made halfway through the round trip.
  const leads = readings.map((r) => r.serverMs + 500 - (r.sentAt + r.receivedAt) / 2).sort((a, b) => a - b)
  let group: number[] = []
  for (let from = 0; from < leads.length; from++) {
    const inside = leads.slice(from).filter((lead) => lead - leads[from]! <= MAX_SPREAD_MS)
    if (inside.length > group.length) group = inside
  }
  if (group.length < 2 || group.length * 2 <= asked) return undefined
  const median = group.length % 2 === 1 ? group[(group.length - 1) / 2]! : (group[group.length / 2 - 1]! + group[group.length / 2]!) / 2
  if (Math.abs(median) > MAX_LEAD_MS) return undefined
  return Math.abs(median) < MIN_LEAD_MS ? 0 : Math.round(median)
}

/** One `Date` header read from `url`'s server, through the light client's own allowlisted fetch. */
async function readClock (url: string, fetch: WebFetch, now: () => number): Promise<ClockReading | undefined> {
  const sentAt = now()
  try {
    const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    const receivedAt = now()
    const header = response.headers.get('date')
    await response.body?.cancel().catch(() => {})
    const serverMs = header === null ? Number.NaN : Date.parse(header)
    return Number.isFinite(serverMs) ? { serverMs, sentAt, receivedAt } : undefined
  } catch {
    return undefined
  }
}

/** The origins asked, each once: the consensus server and every execution RPC. See `clockLead` for what comes back. */
export async function measureClockLead (servers: readonly string[], fetch: WebFetch, now: () => number = Date.now): Promise<number | undefined> {
  const origins = [...new Set(servers.map((server) => new URL(server).origin))]
  const readings = await Promise.all(origins.map(async (origin) => await readClock(`${origin}/`, fetch, now)))
  return clockLead(readings.filter((reading): reading is ClockReading => reading !== undefined), origins.length)
}

/**
 * The name Gnosis Chain's build gives the frames of its glue. Loaded from bytes (`gnosis-build.ts`) it has no path under `node_modules`, and its `data:` URL carries this name;
 * served from a page's own files, the name is the folder the glue is served from.
 */
export const GNOSIS_FRAME = 'orivon-helios-gnosis'

const GNOSIS_FRAME_PATTERN = `;name=${GNOSIS_FRAME};`
/** Where Ethereum's Helios shows in a stack: its WebAssembly glue reads the time from there. */
const ETHEREUM_FRAME = /[\\/]@a16z[\\/]helios[\\/]/
const GNOSIS_ONLY_FRAME = new RegExp(`${GNOSIS_FRAME_PATTERN}|[\\\\/]${GNOSIS_FRAME}[\\\\/]`)

/**
 * The two builds of Helios in this process, which read the time from frames of their own. Ethereum's test networks run the same build as Ethereum's mainnet,
 * so the three share a lead; Gnosis Chain's build has its own, since the servers a measurement asks belong to one chain and its clock is no reference for the other.
 */
type ClockChain = 'ethereum' | 'gnosis'

const chainOf = (network: LightClientNetwork): ClockChain => network === 'gnosis' ? 'gnosis' : 'ethereum'

const leads: Record<ClockChain, number> = { ethereum: 0, gnosis: 0 }
/** The instant Gnosis Chain's Helios build reads as the time, or `undefined` for the true time with the lead added. */
let pinned: number | undefined
/** What `Date.now` was before this file wrapped it, and the wrapper that replaced it. */
let original: (() => number) | undefined
let wrapper: (() => number) | undefined

function trueNow (): number {
  return original === undefined ? Date.now() : original.call(Date)
}

/** The lead the Helios of `network` has now, in ms: positive when the computer's clock is behind, negative when ahead, 0 for no correction. Ethereum's is the default. */
export function heliosClockLead (network: LightClientNetwork = 'mainnet'): number {
  return leads[chainOf(network)]
}

/** A lead is set, never added to: the next measurement replaces it. One that is not a number is taken as 0. It is the lead of `network`'s chain alone. */
export function setHeliosClockLead (ms: number, network: LightClientNetwork = 'mainnet'): void {
  leads[chainOf(network)] = Number.isFinite(ms) ? Math.max(-MAX_LEAD_MS, Math.min(Math.round(ms), MAX_LEAD_MS)) : 0
}

/**
 * Test builds only (`service.ts` calls it when `fixturesAllowed`): Gnosis Chain's build reads this instant as the time, however long it runs, so answers
 * recorded from the chain at that instant are replayed for as long as they are checked. Every check it makes (the checkpoint's age, the slot an update was
 * signed in, how old the newest block may be) still compares against it; only what "now" is changes. Ethereum's client keeps the true time. `undefined` takes the pin back.
 */
export function pinGnosisClock (ms: number | undefined): void {
  pinned = ms !== undefined && Number.isFinite(ms) ? Math.round(ms) : undefined
}

/**
 * Makes `Date.now()` answer with the lead added when Helios asks, and the true time
 * to every other caller of this process (certificates, cache lifetimes, retry
 * times). Helios is told apart by its own frame in the stack, and each chain's build gets its own chain's lead; with no lead set
 * the stack is never read, so a computer with a right clock pays nothing.
 * Safe to call again: it wraps `Date.now` once, and again if something replaced it.
 */
export function installHeliosClock (): void {
  if (wrapper !== undefined && Date.now === wrapper) return
  const before = Date.now
  original = before
  wrapper = function now (): number {
    const real = before.call(Date)
    if (leads.ethereum === 0 && leads.gnosis === 0 && pinned === undefined) return real
    const limit = Error.stackTraceLimit
    let stack: string
    try {
      Error.stackTraceLimit = 4
      stack = new Error().stack ?? ''
    } finally {
      Error.stackTraceLimit = limit
    }
    if (GNOSIS_ONLY_FRAME.test(stack)) return pinned ?? real + leads.gnosis
    return ETHEREUM_FRAME.test(stack) ? real + leads.ethereum : real
  }
  Date.now = wrapper
}

/** The wall clock and the monotonic one, as `clockJump` last saw them. */
let seenWall = 0
let seenMonotonic = 0
const JUMP_MS = 5_000

/**
 * How far the system clock was set since the last call, in ms: the wall clock
 * moved by more than the monotonic one did. Negative when it was set back,
 * positive when it was set forward or the computer woke up (the monotonic
 * clock stops while it sleeps). 0 on the first call and within a few seconds.
 */
export function clockJump (): number {
  const wall = trueNow()
  const monotonic = performance.now()
  const jump = seenWall === 0 ? 0 : (wall - seenWall) - (monotonic - seenMonotonic)
  seenWall = wall
  seenMonotonic = monotonic
  return Math.abs(jump) > JUMP_MS ? Math.round(jump) : 0
}

/** Test seam: back to a process nothing has touched. */
export function resetHeliosClock (): void {
  if (wrapper !== undefined && original !== undefined && Date.now === wrapper) Date.now = original
  wrapper = undefined
  original = undefined
  leads.ethereum = 0
  leads.gnosis = 0
  pinned = undefined
  seenWall = 0
}
