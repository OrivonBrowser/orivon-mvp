// A computer whose clock is off from the chain's cannot start Helios. Behind,
// it refuses any update signed in a slot the local clock has not reached yet;
// ahead, it refuses a newest block more than 60 s older than the local clock.
// This file measures how far off the clock is, from the `Date` header of the
// servers the light client already talks to (`judgeClock` is the one rule that
// reads them), and lends that lead (positive when the clock is behind, negative
// when ahead) to what judges dates: Helios, IPNS records and the IPFS node.
// Certificate checks are Chromium's and are never lent it, except the node's
// own TLS, which reads the node's clock; that lead is only a `broad` one.
// Signatures are still checked, so a wrong clock cannot make Helios accept a
// forged header. A negative lead lets it take a newest block up to that much
// older than its 60 s bound, and a lie can at worst hand it, or an IPNS lookup,
// older, validly signed data, as a stale server can.
//
// Up to a day, more than half of the servers asked telling the same time is
// enough, so servers of one operator cannot decide where the others answer.
// Where they do not (a network that blocks half of them), three operators
// agreeing with no answer against them is. That lets three lying operators move
// a clock a day where the honest ones are made silent, against four of six
// where they answer. A lead past a day asks for the three operators, since it
// also moves what it can make Orivon accept by days: the checkpoint's 14-day
// limit, a record's validity. Past `MAX_BROAD_LEAD_MS` nothing is believed: no
// server's certificate is valid that far from the true time.

import { getDomain } from 'tldts'
import type { WebFetch } from '../egress.js'

/** The most that half of the servers asked can move the clock: wall-clock time-zone mistakes are the common cause, and reach 14 hours either way. */
export const MAX_LEAD_MS = 24 * 60 * 60_000
/** The most anything can. Public certificates last under 400 days, so a clock further out reaches no server to ask. */
export const MAX_BROAD_LEAD_MS = 400 * 24 * 60 * 60_000
/** How many different operators, all agreeing, a lead past `MAX_LEAD_MS` needs, or one half of the servers would not carry. Provisional: nothing measured settles it. */
const BROAD_OPERATORS = 3
/** Below this the clock is as right as a `Date` header can tell (it counts whole seconds). */
const MIN_LEAD_MS = 2_000
/** Servers whose clocks differ by more than this from each other are not a reference for anything. */
const MAX_SPREAD_MS = 30_000
/** Long enough for a tunnel's first request, which is slow to open. */
const PROBE_TIMEOUT_MS = 15_000
/** How long the rest are waited for once most servers have said the time. */
export const CLOCK_GRACE_MS = 2_000

export interface ClockReading {
  /** The server's `Date` header, in ms since the epoch. */
  readonly serverMs: number
  /** The local clock when the request left and when its answer arrived. */
  readonly sentAt: number
  readonly receivedAt: number
  /** The host name of the server that answered; readings without one never count as different operators. */
  readonly server?: string
}

/** Who runs a server, as far as its name says: the registrable domain, or the whole host name where it has none (an address, a local name). */
export function operatorOf (host: string): string {
  return getDomain(host) ?? host
}

export interface ClockLead {
  /** How far the local clock is behind the servers, in ms, negative when ahead; 0 when they say it is right. */
  readonly ms: number
  /** Whether three operators agree on it and no server that answered differs. */
  readonly broad: boolean
}

/**
 * What the readings say of the local clock, or `undefined` when they cannot be
 * taken as one answer: fewer than two agreeing within 30 s, neither half of the
 * `asked` servers nor three operators without a dissenter behind them, or a
 * lead past what that evidence carries. The lead is the middle of the largest
 * group that agrees, never one server's word.
 * `asked` counts the servers that were asked, not only those that answered.
 */
export function judgeClock (readings: readonly ClockReading[], asked: number = readings.length): ClockLead | undefined {
  if (readings.length < 2) return undefined
  // A `Date` header counts whole seconds, so the server's real time is half a second past it; the answer was made halfway through the round trip.
  const leads = readings.map((r) => ({ ms: r.serverMs + 500 - (r.sentAt + r.receivedAt) / 2, server: r.server })).sort((a, b) => a.ms - b.ms)
  let group: typeof leads = []
  for (let from = 0; from < leads.length; from++) {
    const inside = leads.slice(from).filter((lead) => lead.ms - leads[from]!.ms <= MAX_SPREAD_MS)
    if (inside.length > group.length) group = inside
  }
  const operators = new Set(group.flatMap((lead) => lead.server === undefined ? [] : [operatorOf(lead.server)]))
  const broad = group.length === leads.length && operators.size >= BROAD_OPERATORS
  if (group.length < 2 || (group.length * 2 <= asked && !broad)) return undefined
  const median = group.length % 2 === 1 ? group[(group.length - 1) / 2]!.ms : (group[group.length / 2 - 1]!.ms + group[group.length / 2]!.ms) / 2
  if (Math.abs(median) > (broad ? MAX_BROAD_LEAD_MS : MAX_LEAD_MS)) return undefined
  return { ms: Math.abs(median) < MIN_LEAD_MS ? 0 : Math.round(median), broad }
}

/** `judgeClock`'s lead alone. */
export function clockLead (readings: readonly ClockReading[], asked: number = readings.length): number | undefined {
  return judgeClock(readings, asked)?.ms
}

/**
 * One `Date` header read from `url`'s server, through the light client's own allowlisted fetch. Asked with OPTIONS, which a
 * server answers itself: several public ones redirect a GET or HEAD of their root to a documentation page, and a redirect,
 * never followed, gives no reading.
 */
async function readClock (url: string, fetch: WebFetch, now: () => number): Promise<ClockReading | undefined> {
  const sentAt = now()
  try {
    const response = await fetch(url, { method: 'OPTIONS', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    const receivedAt = now()
    const header = response.headers.get('date')
    await response.body?.cancel().catch(() => {})
    const serverMs = header === null ? Number.NaN : Date.parse(header)
    return Number.isFinite(serverMs) ? { serverMs, sentAt, receivedAt, server: new URL(url).hostname } : undefined
  } catch {
    return undefined
  }
}

/** A `Date` reading of each origin among `servers`, once each, and how many were asked. A server that says nothing for `CLOCK_GRACE_MS` after most have answered is left out. */
export async function readClocks (servers: readonly string[], fetch: WebFetch, now: () => number = Date.now): Promise<{ readonly readings: ClockReading[], readonly asked: number }> {
  const origins = [...new Set(servers.map((server) => new URL(server).origin))]
  const readings: ClockReading[] = []
  let grace: ReturnType<typeof setTimeout> | undefined
  await new Promise<void>((resolve) => {
    let waiting = origins.length
    if (waiting === 0) resolve()
    for (const origin of origins) {
      // orivon:floating-ok -- `readClock` never rejects
      void readClock(`${origin}/`, fetch, now).then((reading) => {
        if (reading !== undefined) readings.push(reading)
        if (--waiting === 0) resolve()
        else if (readings.length * 2 > origins.length) grace ??= setTimeout(resolve, CLOCK_GRACE_MS)
      })
    }
  })
  clearTimeout(grace)
  // A copy: an answer that comes later changes nothing.
  return { readings: [...readings], asked: origins.length }
}

/** What the consensus server and every execution RPC say of the clock. See `judgeClock` for what comes back. */
export async function measureClockLead (servers: readonly string[], fetch: WebFetch, now: () => number = Date.now): Promise<ClockLead | undefined> {
  const { readings, asked } = await readClocks(servers, fetch, now)
  return judgeClock(readings, asked)
}

/** The chunk the build gives Helios alone (scripts/build/bundles/helios-chunk.ts). */
export const HELIOS_CHUNK_NAME = 'helios'

/**
 * Where Helios's own frames show in a stack: its WebAssembly glue reads the time
 * from there. Run from source that is the package's folder; in a build it is the
 * chunk named above. The build fails when the glue is anywhere this does not match.
 */
export const HELIOS_FRAME = new RegExp(`[\\\\/](?:@a16z[\\\\/]helios[\\\\/]|chunks[\\\\/]${HELIOS_CHUNK_NAME}-[\\w-]+\\.js)`)

let lead = 0
/** What `Date.now` was before this file wrapped it, and the wrapper that replaced it. */
let original: (() => number) | undefined
let wrapper: (() => number) | undefined

function trueNow (): number {
  return original === undefined ? Date.now() : original.call(Date)
}

/** The lead Helios's clock has now, in ms: positive when the computer's clock is behind, negative when ahead, 0 for no correction. */
export function heliosClockLead (): number {
  return lead
}

/** A lead is set, never added to: the next measurement replaces it. One that is not a number is taken as 0. */
export function setHeliosClockLead (ms: number): void {
  lead = Number.isFinite(ms) ? Math.max(-MAX_BROAD_LEAD_MS, Math.min(Math.round(ms), MAX_BROAD_LEAD_MS)) : 0
}

/** A moment of the chain's time Helios is told it still is, until `until`, both in ms since the epoch (`older-head.ts`). */
export interface ClockHold {
  readonly at: number
  readonly until: number
}

/** `owner` is whoever follows the chain: the host has one Helios clock, and a light client for the direct route and one for each tunnel route. */
let hold: ClockHold & { readonly owner: object } | undefined
/** Until when each owner needs the true time: it follows the chain by Helios's own rule, or is starting. */
const current = new Map<object, number>()

/**
 * Holds Helios's clock, and only Helios's, at `at`; `undefined` lets go of the caller's own hold. It never tells a time later
 * than the true one, and lets itself go at `until`. An owner that holds no longer needs the true time, so it stands in no
 * other's way.
 */
export function holdHeliosClock (next: ClockHold | undefined, owner: object): void {
  if (next !== undefined) {
    hold = { ...next, owner }
    current.delete(owner)
  } else if (hold?.owner === owner) hold = undefined
}

/** `owner` was just given an answer Helios is to judge at the true time, until `until`: another's hold does not apply meanwhile. */
export function heliosClockWanted (owner: object, until: number): void {
  current.set(owner, until)
}

/** Whether somebody other than the hold's owner needs the true time. */
function wantedByAnother (owner: object, chain: number): boolean {
  for (const [other, until] of current) if (other !== owner && chain < until) return true
  return false
}

/** The time Helios is told when this computer's clock reads `real`. */
function heliosTime (real: number): number {
  const chain = real + lead
  return hold !== undefined && chain < hold.until && !wantedByAnother(hold.owner, chain) ? Math.min(chain, hold.at) : chain
}

/** Whether Helios is being told a time earlier than the chain's. */
export function heliosClockHeld (): boolean {
  const real = trueNow()
  return heliosTime(real) !== real + lead
}

/** This computer's time with the lead added where one is known: what IPNS records are judged by. */
export function correctedNow (): number {
  return trueNow() + lead
}

/**
 * Makes `Date.now()` answer with the lead added, or the held time, when Helios asks,
 * and the true time to every other caller of this process (certificates, cache
 * lifetimes, retry times). Helios is told apart by its own frame in the stack;
 * with no lead and no hold the stack is never read, so a computer with a right
 * clock pays nothing.
 * Safe to call again: it wraps `Date.now` once, and again if something replaced it.
 */
export function installHeliosClock (): void {
  if (wrapper !== undefined && Date.now === wrapper) return
  const before = Date.now
  original = before
  wrapper = function now (): number {
    const real = before.call(Date)
    const told = heliosTime(real)
    if (told === real) return real
    const limit = Error.stackTraceLimit
    let stack: string
    try {
      Error.stackTraceLimit = 4
      stack = new Error().stack ?? ''
    } finally {
      Error.stackTraceLimit = limit
    }
    return HELIOS_FRAME.test(stack) ? told : real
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
  lead = 0
  hold = undefined
  current.clear()
  seenWall = 0
}
