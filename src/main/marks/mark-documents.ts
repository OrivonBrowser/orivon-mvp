// The state main keeps for the `<orivon-mark>` elements of each tab's current document, and the rules that bound it: the
// grant gates every lookup, a subject is looked up once for a document and at most `MARK_LIMITS.perDocument` distinct subjects
// are, whatever the page rewrites `of` to. Pure over its dependencies, so it runs under plain vitest; `./install-marks.ts`
// binds it to the tabs.
import { randomBytes } from 'node:crypto'
import type { Broker } from '../../broker/broker-contracts.js'
import { MARK_LIMITS } from '../../contracts/index.js'
import type { MarkSize } from '../../contracts/index.js'
import type { MarkDraw, MarkFeedMessage, MarkSubject } from '../../trust/mark-draw.js'
import type { PageMark } from '../browsing/page-mark.js'
import { askedOutcome, drawOf, neutralOutcome, reasonOf } from './mark-display.js'
import type { MarkOutcome, NeutralReason } from './mark-display.js'

/** Elements of one document main keeps a place for; one past them is never drawn. */
export const MAX_SLOTS = 512

export interface MarkDocumentsDeps {
  /** Whether the origin holds `trust.score` now. */
  readonly granted: (origin: string) => boolean
  /** Whether the person has switched off the standard that answers a score (Web3 Score), now: no page reads a mark's result while it is, a grant or none. */
  readonly standardOff: () => boolean
  /** The lookup (`page-score-lookup.ts`); it rejects `limit` past the origin's allowance, and nothing else. */
  readonly markFor: (origin: string, subject: string, way: string) => Promise<PageMark>
  readonly log?: (line: string) => void
  /** Runs a function after the current synchronous turn; tests pass their own. */
  readonly defer?: (run: () => void) => void
}

/** Where a document's draws go: the top frame of its tab, only while that frame is still at `origin`. */
export interface DocumentLink {
  readonly origin: string
  /** How the page leaves now (`../sessions/page-way.ts`): what is asked for its marks leaves by it. */
  readonly way: () => string
  readonly send: (message: MarkFeedMessage) => boolean
  /** Whether the frame is still the one the document was opened for; a document that is not is left alone and forgotten. */
  readonly current: () => boolean
}

/** What a trusted press on an element is about. */
export interface PressedMark {
  readonly subject: string
  readonly origin: string
  readonly granted: boolean
  readonly outcome: MarkOutcome
}

interface Slot {
  of: string
  /** The version the watcher gave this naming of the element; every draw for it carries it back. */
  version: number
  size: MarkSize
  outcome: MarkOutcome | undefined
  /** The version of the answer being waited for: a newer ask makes an older answer obsolete. */
  ask: number
}

interface DocState {
  readonly doc: string
  readonly link: DocumentLink
  readonly slots: Map<number, Slot>
  /** Every distinct subject this document has had looked up, in the order it asked; the bound counts these. */
  readonly subjects: Map<string, Promise<MarkOutcome>>
  queue: MarkDraw[]
  flushing: boolean
  lastSummary: string
}

export interface MarkDocuments {
  /** A new document in the tab `key`: the one before it is gone. Returns the number the document's messages carry. */
  open: (key: object, link: DocumentLink) => string
  subjects: (key: object, doc: string, items: readonly MarkSubject[]) => void
  pressed: (key: object, doc: string, slot: number) => PressedMark | undefined
  /** Whether the tab's current document has elements main draws. */
  marked: (key: object) => boolean
  /** Asks the page's elements to pulse, for the person who asked to see which marks are the browser's. False when the tab has none. */
  pulse: (key: object) => boolean
  /** The grant or the providers changed: every document, or those of `origin`, is resolved again. */
  refresh: (origin?: string) => void
  close: (key: object) => void
}

/** Whether `origin` holds `trust.score` now: the broker's own check, the one `orivon.trust.mark` makes. */
export function holdsScoreGrant (broker: Pick<Broker, 'trust'> | undefined, origin: string): boolean {
  if (broker === undefined) return false
  try {
    broker.trust.requireScoreGrant(origin)
    return true
  } catch {
    return false
  }
}

const isLimit = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'limit'

export function createMarkDocuments (deps: MarkDocumentsDeps): MarkDocuments {
  const log = deps.log ?? ((line: string) => { console.log(line) })
  const defer = deps.defer ?? queueMicrotask
  const byKey = new WeakMap<object, DocState>()
  const live = new Set<DocState>()

  function summarise (state: DocState): void {
    const counts = new Map<string, number>()
    for (const slot of state.slots.values()) {
      if (slot.outcome === undefined) continue
      const word = reasonOf(slot.outcome) ?? 'judged'
      counts.set(word, (counts.get(word) ?? 0) + 1)
    }
    const text = [...counts].map(([word, count]) => `${word} ${String(count)}`).sort().join(', ')
    if (text === state.lastSummary) return
    state.lastSummary = text
    log(`[marks] ${state.link.origin}: ${String(state.slots.size)} marks${text === '' ? '' : `: ${text}`}`)
  }

  function flush (state: DocState): void {
    state.flushing = false
    const draws = state.queue
    state.queue = []
    if (draws.length === 0 || !live.has(state)) return
    state.link.send({ type: 'draw', doc: state.doc, draws })
    summarise(state)
  }

  function draw (state: DocState, slot: number, entry: Slot, outcome: MarkOutcome): void {
    entry.outcome = outcome
    state.queue = state.queue.filter((queued) => queued.slot !== slot)
    state.queue.push(drawOf(slot, entry.version, outcome, deps.granted(state.link.origin)))
    if (state.flushing) return
    state.flushing = true
    defer(() => { flush(state) })
  }

  /** The outcome for a subject: looked up once for the document, and only within the bounds. */
  function resolve (state: DocState, subject: string): Promise<MarkOutcome> {
    const { origin } = state.link
    if (!deps.granted(origin)) return Promise.resolve(neutralOutcome('no-grant'))
    if (deps.standardOff()) return Promise.resolve(neutralOutcome('standard-off'))
    if (subject.length === 0 || subject.length > MARK_LIMITS.subjectChars) return Promise.resolve(neutralOutcome('names-nothing'))
    const held = state.subjects.get(subject)
    if (held !== undefined) return held
    if (state.subjects.size >= MARK_LIMITS.perDocument) return Promise.resolve(neutralOutcome('over-cap'))
    const asking = deps.markFor(origin, subject, state.link.way()).then(askedOutcome, (error: unknown): MarkOutcome => {
      // Past the allowance is not an answer to keep: the next ask for the subject may fit.
      if (isLimit(error) && state.subjects.get(subject) === asking) state.subjects.delete(subject)
      return neutralOutcome(isLimit(error) ? 'over-allowance' : 'not-judged')
    })
    state.subjects.set(subject, asking)
    return asking
  }

  function settle (state: DocState, slot: number, entry: Slot): void {
    const ask = ++entry.ask
    void resolve(state, entry.of).then((outcome) => {
      if (!live.has(state) || state.slots.get(slot) !== entry || entry.ask !== ask) return
      draw(state, slot, entry, outcome)
    }).catch((error: unknown) => { console.error('[marks] a mark could not be drawn:', error) })
  }

  function withState (key: object, doc: string): DocState | undefined {
    const state = byKey.get(key)
    return state !== undefined && state.doc === doc && live.has(state) ? state : undefined
  }

  return {
    open (key, link) {
      const before = byKey.get(key)
      if (before !== undefined) live.delete(before)
      const state: DocState = { doc: randomBytes(12).toString('hex'), link, slots: new Map(), subjects: new Map(), queue: [], flushing: false, lastSummary: '' }
      byKey.set(key, state)
      live.add(state)
      return state.doc
    },
    subjects (key, doc, items) {
      const state = withState(key, doc)
      if (state === undefined) return
      for (const item of items) {
        const held = state.slots.get(item.slot)
        if (held === undefined && state.slots.size >= MAX_SLOTS) continue
        const entry: Slot = held ?? { of: item.of, version: item.v, size: item.size, outcome: undefined, ask: 0 }
        const named = held === undefined || held.of !== item.of
        entry.of = item.of
        entry.version = item.v
        entry.size = item.size
        state.slots.set(item.slot, entry)
        // A change of size or mark names nothing new: the answer in hand is drawn again and no one is asked.
        if (!named && entry.outcome !== undefined) draw(state, item.slot, entry, entry.outcome)
        else settle(state, item.slot, entry)
      }
    },
    pressed (key, doc, slot) {
      const state = withState(key, doc)
      const entry = state?.slots.get(slot)
      if (state === undefined || entry === undefined) return undefined
      return { subject: entry.of, origin: state.link.origin, granted: deps.granted(state.link.origin), outcome: entry.outcome ?? neutralOutcome('not-judged') }
    },
    marked (key) {
      const state = byKey.get(key)
      return state !== undefined && live.has(state) && state.slots.size > 0
    },
    pulse (key) {
      const state = byKey.get(key)
      return state !== undefined && live.has(state) && state.slots.size > 0 && state.link.send({ type: 'pulse', doc: state.doc })
    },
    refresh (origin) {
      for (const state of live) {
        if (origin !== undefined && state.link.origin !== origin) continue
        if (!state.link.current()) {
          live.delete(state)
          continue
        }
        state.subjects.clear()
        for (const [slot, entry] of [...state.slots].sort(([a], [b]) => a - b)) settle(state, slot, entry)
      }
    },
    close (key) {
      const state = byKey.get(key)
      if (state !== undefined) live.delete(state)
      byKey.delete(key)
    }
  }
}

export type { NeutralReason }
