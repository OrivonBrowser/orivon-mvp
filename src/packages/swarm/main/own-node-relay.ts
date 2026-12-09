// The browser's side of the person's requests about the node they named: the package's page asks, this lends the Swarm node's page the request and takes its answer back in the page's report
// (`../integration/own-node-wire.ts`). The page keeps the node, its address, its choice and its token, and decides every answer; nothing of them is kept here but the last view the page reported, and what the
// browser remembers of the last run until the page reports (`./own-node-memory.ts`).
// A typed token is in the lent request only while a check waits, and is dropped as the answer arrives or the wait ends. No Electron: the doors are handed in.
import { randomUUID } from 'node:crypto'
import { setOwnNodePlace } from '../../../main/sessions/own-node-place.js'
import { REQUEST_VALUE, answerOfReport, countsOfReport, viewOfReport } from '../integration/own-node-wire.js'
import type { OwnNodeCountsReading } from '../integration/own-node-counts.js'
import type { NodeKind } from '../publisher/ports.js'
import type { OwnNodeReply, OwnNodeView } from '../publisher/own-node/view.js'
import type { OwnNodePlace } from '../../../main/sessions/own-node-place.js'
import { memoryOwnNodeMemory, sameRemembered } from './own-node-memory.js'
import type { OwnNodeMemory } from './own-node-memory.js'

/** Where the node the view names listens, when that is this computer or a home network (a node on the internet is an ordinary website to a page): what the gate that keeps every page away from it is told. */
export function placeOfView (view: OwnNodeView | undefined): OwnNodePlace | undefined {
  if (view === undefined || view.road !== 'local' || view.url === undefined) return undefined
  try {
    const url = new URL(view.url)
    return { host: url.hostname, port: url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port) }
  } catch {
    return undefined
  }
}

/** How long a request waits for the page's answer: a check asks a node that may be slow, and a page that never answers leaves the person's box as it was. */
export const ANSWER_WAIT_MS = 45_000
export const NO_ANSWER_WORDS = 'The Swarm node\'s page did not answer. Try again in a moment.'

/** What the package's page asks of the node the person named. */
export interface OwnNodeDoor {
  /** The view the node's page last reported; undefined while it has not reported. */
  view: () => OwnNodeView | undefined
  check: (input: { readonly url?: unknown, readonly token?: unknown }) => Promise<OwnNodeReply | undefined>
  choose: (which: NodeKind) => Promise<OwnNodeReply | undefined>
  forget: () => Promise<OwnNodeReply | undefined>
}

export interface OwnNodeRelay extends OwnNodeDoor {
  /** Whether the person chose the node they named: what the page last reported and, until it reports, what the browser remembered of the last run, so a restart never reads it as the browser's node. */
  readonly chosen: () => NodeKind
  /** What the node's page last counted of the node the person named, for the report; undefined while it has told none. */
  readonly counts: () => OwnNodeCountsReading | undefined
  /** The texts lent to the node's page now: the waiting request, if any. */
  readonly lent: () => Record<string, string>
  /** Takes a report of the node's page: its counts, and its view when it carries one. */
  readonly take: (report: Readonly<Record<string, string | number | boolean>>) => void
  /** Reads what the browser kept of the last run and tells the gate where the person's node is, before the page has reported; what the page reports from then on is kept in its place. */
  readonly remember: (memory: OwnNodeMemory) => void
}

export function createOwnNodeRelay (waitMs: number = ANSWER_WAIT_MS, placed: (place: OwnNodePlace | undefined) => void = () => {}): OwnNodeRelay {
  let memory: OwnNodeMemory = memoryOwnNodeMemory()
  let view: OwnNodeView | undefined
  let counted: OwnNodeCountsReading | undefined
  let waiting: { readonly id: string, readonly text: string, readonly done: (answer: { ok: boolean, words: string }) => void } | undefined
  let queue: Promise<unknown> = Promise.resolve()

  const ask = async (request: Record<string, unknown>): Promise<OwnNodeReply | undefined> => {
    const run = async (): Promise<OwnNodeReply | undefined> => {
      const id = randomUUID()
      const answer = await new Promise<{ ok: boolean, words: string } | undefined>((resolve) => {
        const timer = setTimeout(() => { resolve(undefined) }, waitMs)
        waiting = { id, text: JSON.stringify({ id, ...request }), done: (said) => { clearTimeout(timer); resolve(said) } }
      })
      waiting = undefined
      if (view === undefined) return undefined
      return { ok: answer?.ok ?? false, words: answer?.words ?? NO_ANSWER_WORDS, view }
    }
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return await next
  }

  return {
    view: () => view,
    chosen: () => view?.chosen ?? memory.read().chosen,
    remember (kept) {
      memory = kept
      placed(kept.read().place)
    },
    counts: () => counted,
    lent: () => waiting === undefined ? {} : { [REQUEST_VALUE]: waiting.text },
    take (report) {
      counted = countsOfReport(report) ?? counted
      const held = viewOfReport(report)
      if (held === undefined) return
      view = held
      const place = placeOfView(held)
      placed(place)
      const now = { chosen: held.chosen, place }
      if (!sameRemembered(memory.read(), now)) memory.write(now)
      const answer = answerOfReport(report)
      if (answer !== undefined && answer.id === waiting?.id) waiting.done(answer)
    },
    check: async (input) => await ask({ type: 'check', url: typeof input.url === 'string' ? input.url : '', token: typeof input.token === 'string' ? input.token : '' }),
    choose: async (node) => await ask({ type: 'choose', node }),
    forget: async () => await ask({ type: 'forget' })
  }
}

let shared: OwnNodeRelay | undefined

/** The relay of this process: the package's registration lends it to the node's page, and what still reads the person's choice (the feed path of the older codes) reads it here. */
export function sharedOwnNodeRelay (): OwnNodeRelay {
  shared ??= createOwnNodeRelay(ANSWER_WAIT_MS, setOwnNodePlace)
  return shared
}
