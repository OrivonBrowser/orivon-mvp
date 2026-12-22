// When a page of the web may first load: every session must be routed, every enabled extension loaded, every installed
// app served and every hold met (`holdWebContent`) before a website's first request. Every path from an address to a web page calls `deferUntilWebReady` first; Orivon's own
// pages (the new tab, `orivon://`) never wait. DESIGN.md says why the gate is on tabs and not on requests.
import { exposeWebReady, webReadyDelayMs } from './web-ready-test-seam.js'

let opening = false
let open = false
let release: () => void = () => {}
const ready = new Promise<void>((resolve) => { release = resolve })
exposeWebReady(ready)
let endTail: () => void = () => {}
const tailEnded = new Promise<void>((resolve) => { endTail = resolve })

interface Hold {
  readonly what: string
  readonly boundMs: number
  /** Whether `until` has settled; a hold that has settled by the opening makes no page wait. */
  done: boolean
  readonly settled: Promise<void>
}

const holds: Hold[] = []

/**
 * Makes the opening wait for `until`, but never longer than `boundMs` from the opening: `openWebContent` lets pages in once every hold has settled or reached its bound.
 * A hold that fails counts as settled. One line says, for each hold pages waited for, how long. A hold asked for after `openWebContent` was called holds nothing.
 */
export function holdWebContent (what: string, until: Promise<unknown>, boundMs: number): void {
  if (opening) {
    console.warn(`[startup] a hold asked for after web pages were let in holds nothing: ${what}`)
    return
  }
  const hold: Hold = { what, boundMs, done: false, settled: until.then(() => { hold.done = true }, () => { hold.done = true }) }
  holds.push(hold)
}

async function waitFor (hold: Hold, since: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>((resolve) => { timer = setTimeout(() => { resolve(false) }, hold.boundMs) })
  const settled = await Promise.race([hold.settled.then(() => true), late])
  clearTimeout(timer)
  const ms = Math.round(performance.now() - since)
  console.log(settled ? `[startup] web pages waited ${String(ms)} ms for ${hold.what}` : `[startup] web pages gave up waiting after ${String(ms)} ms for ${hold.what}`)
}

/** Whether web pages may load now. */
export function isWebContentReady (): boolean {
  return open
}

/** Settles once web pages may load, and at once when they already may. */
export function webContentReady (): Promise<void> {
  return ready
}

/** Settles once the start's tail has ended: every session routed, every extension loaded, every installed app served. A web page may still wait for a hold then; what needs only the tail does not. */
export function startTailEnded (): Promise<void> {
  return tailEnded
}

/** Lets web pages load once every hold is met (`holdWebContent`), and runs what waited for it, in the order it asked. The start calls it once, when the route and the extensions are in place; a second call does nothing. */
export function openWebContent (): void {
  if (opening) return
  opening = true
  endTail()
  const letIn = (): void => { open = true; release() }
  const afterHolds = (): void => {
    const delay = webReadyDelayMs()
    if (delay === 0) letIn()
    else setTimeout(letIn, delay).unref()
  }
  const unmet = holds.filter((hold) => !hold.done)
  if (unmet.length === 0) { afterHolds(); return }
  const since = performance.now()
  Promise.all(unmet.map(async (hold) => { await waitFor(hold, since) })).then(afterHolds).catch((error: unknown) => { console.error('[startup] the wait before web pages could not be kept:', error); letIn() })
}

/**
 * When web pages may not load yet, calls `later` once they may and answers true, and the caller stops: what it was
 * asked to open is not lost, only late. Otherwise does nothing and answers false, and the caller goes on. A caller that
 * needs the opened tab's id (a restored tab gets its pin, title and history by it) must wait here before it opens.
 */
export function deferUntilWebReady (later: () => void): boolean {
  if (open) return false
  ready.then(later).catch((error: unknown) => { console.error('[startup] a request that waited for web content failed:', error) })
  return true
}
