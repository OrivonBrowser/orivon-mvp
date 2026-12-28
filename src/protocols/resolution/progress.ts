// The steps one load lists while it runs, in one shape for every resolver and source: the core opens each step, names who does it and
// what it does, and ends it; a provider only says one line through the `StepReport` it is handed. Rationale: README.md's Design notes.

/** The stages of a load, in the order they are listed. */
export const LOAD_STAGES = ['route', 'name', 'content', 'page'] as const
export type LoadStage = typeof LOAD_STAGES[number]
/** `asking`: the walk stopped at this row to ask the person (a row set to Ask, a held source). */
export type LoadStepState = 'running' | 'done' | 'failed' | 'skipped' | 'asking'

/** The most steps a snapshot lists: past it, the oldest ended steps of the content stage are folded away. */
export const MAX_LOAD_STEPS = 24
/** The most characters of `by`, of `label` and of `detail`. */
export const MAX_STEP_BY = 48
export const MAX_STEP_LABEL = 80
export const MAX_STEP_DETAIL = 100
/** How long after a load ended well the files its page asks for are still counted on it: less than main keeps an ended load, so a count never reaches main after it forgot the load. */
export const FILES_COUNTED_FOR_MS = 45_000
/** The most files named as still being sent at once: past it a file is counted, never named. */
export const MAX_OPEN_FILES = 256

/** What a step is opened with: its stage, who does it, what it does, and the most the core gives it. */
export interface StepSpec {
  readonly stage: LoadStage
  readonly by: string
  readonly label: string
  readonly limitMs?: number
}

export interface LoadStep {
  readonly stage: LoadStage
  /** Who does it, as the person reads it: "ENS", an installed integration's row name. 1-48 characters. */
  readonly by: string
  /** What it does: "Finding where vitalik.eth points", "Loading the content". 1-80 characters. */
  readonly label: string
  readonly state: LoadStepState
  /** The last line its doer reported, or the core's word when it ended ("did not answer within 6.2 s"). 1-100 characters. */
  readonly detail?: string
  /** 0 to 1, only while the doer says how far along it is: an ended step has none. */
  readonly fraction?: number
  /** Milliseconds from the load's start. */
  readonly startedMs: number
  /** Milliseconds from the load's start; absent while running or asking. */
  readonly endedMs?: number
  /** The most the core gives this step before it is ended and the next tried (a row's share of the load's time). */
  readonly limitMs?: number
}

/** What the page asked for after its document, counted on the load that served the document. Counts of files, never a list of them. */
export interface PageFiles {
  /** Files asked for. Each is served, failed or cancelled once; `served + failed + cancelled <= asked`. */
  readonly asked: number
  readonly served: number
  readonly failed: number
  /** Files whose client closed the request before the body was sent whole (the tab reloaded and asked again): neither served nor failed, and left out of every number a person is shown. Absent while none was. */
  readonly cancelled?: number
  /** Bytes sent of them, those of a file that failed or was cancelled included. */
  readonly bytes: number
  /** The path of the latest file asked for that is still being sent. 1-80 characters; absent when none is, or when more than `MAX_OPEN_FILES` are. */
  readonly waiting?: string
  /** Milliseconds from the load's start when the last file ended. */
  readonly lastEndedMs?: number
}

export interface LoadSteps {
  /** Epoch milliseconds the load started, on the clock the load was made with. */
  readonly startedAt: number
  /** In stage order, then opening order. At most `MAX_LOAD_STEPS`. */
  readonly steps: readonly LoadStep[]
  /** How many ended steps were folded away to keep the list at `MAX_LOAD_STEPS`. */
  readonly folded?: number
  /** The files the page asked for after its document, once one was asked. They are counted after `ended` as well, which changes nothing above. */
  readonly files?: PageFiles
  /** Set once the load is over: `loaded` (a site was mounted and its document served) or `failed`. A step still running then is settled: skipped after `loaded`, failed ("stopped") after `failed`. */
  readonly ended?: 'loaded' | 'failed'
}

/** What a resolver or a source is handed to say what it is doing now, for the step the core opened for it. Replaces the last line. Never throws. */
export type StepReport = (detail: string, fraction?: number) => void

/** The core's side of one step. Each call after the step ended, or after the load did, changes nothing. */
export interface StepHandle {
  readonly report: StepReport
  /** Ends the step; without a line, the last one reported stays. */
  done: (detail?: string) => void
  failed: (detail: string) => void
  skipped: (detail?: string) => void
  /** The walk stopped here to ask the person: the step is not over. */
  asking: (detail?: string) => void
  setLimit: (ms: number) => void
}

/** The core's side of one file the page asked for. Each call after the file ended, or after the counting stopped, changes nothing. */
export interface FileHandle {
  /** The bytes sent of the file so far, in all. */
  received: (totalBytes: number) => void
  done: () => void
  /** The file could not be served: a block missing or not matching its address, a path the site does not hold, a read that timed out. */
  failed: () => void
  /** The client closed the request before the body was sent whole: nothing about the file failed. */
  cancelled: () => void
}

interface Slot {
  stage: LoadStage
  by: string
  label: string
  state: LoadStepState
  detail?: string
  fraction?: number
  startedMs: number
  endedMs?: number
  limitMs?: number
}

const STRIPPED = /[\p{Cc}\p{Cf}\p{Cs}]/gu
/** A character, or the start of the text, with its first three combining marks, then the marks past them. */
const STACKED_MARKS = /((?:^|\P{M})\p{M}{3})\p{M}+/gu
/** More than a line can ever keep, so cleaning a huge string costs the same as cleaning a long one. */
const MOST_READ = 4096

/**
 * The one cleaning rule for text a person is shown from a provider, applied at every hop it crosses: one line of plain text, with control,
 * bidi-override and unpaired surrogate characters gone, whitespace collapsed, at most three combining marks left after a character (a stack of
 * them climbs over the lines above and below), and the whole cut to `max` with an ellipsis. Undefined for what is not text or is empty once cleaned.
 */
export function lineOf (text: unknown, max: number = MAX_STEP_DETAIL): string | undefined {
  if (typeof text !== 'string') return undefined
  const plain = text.slice(0, MOST_READ).replace(STRIPPED, (char) => /\s/u.test(char) ? ' ' : '').replace(/\s+/gu, ' ').trim().replace(STACKED_MARKS, '$1')
  if (plain === '') return undefined
  if (plain.length <= max) return plain
  const cut = plain.slice(0, max - 1)
  return `${(/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut).trimEnd()}\u2026`
}

/** How far along a step is: a finite number from 0 to 1, or nothing. */
export const fractionOf = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : undefined
const durationOf = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
const isEnded = (slot: Slot): boolean => slot.state === 'done' || slot.state === 'failed' || slot.state === 'skipped'

/** What a step shows when its doer gave no name: every step the snapshot lists can be read. */
const UNNAMED = { by: 'Orivon', label: 'Working' }

const NO_HANDLE: StepHandle = { report: () => {}, done: () => {}, failed: () => {}, skipped: () => {}, asking: () => {}, setLimit: () => {} }
const NO_FILE: FileHandle = { received: () => {}, done: () => {}, failed: () => {}, cancelled: () => {} }

/** One load's steps. The clock is injected; a listener is told after each change (the caller coalesces), and one that throws is ignored. */
export class LoadProgress {
  private readonly startedAt: number
  private readonly slots: Slot[] = []
  private folded = 0
  private result: 'loaded' | 'failed' | undefined
  private endedAt = 0
  private readonly listeners = new Set<() => void>()
  private readonly counts = { asked: 0, served: 0, failed: 0, cancelled: 0, bytes: 0 }
  /** The files named as still being sent, the latest asked last. */
  private readonly waiting = new Map<object, string>()
  private lastFileEndedMs: number | undefined

  constructor (private readonly now: () => number = Date.now) {
    this.startedAt = now()
  }

  open (step: StepSpec): StepHandle {
    if (this.result !== undefined) return NO_HANDLE
    if (this.slots.length >= MAX_LOAD_STEPS) {
      const victim = this.foldable()
      if (victim < 0) return NO_HANDLE
      this.slots.splice(victim, 1)
      this.folded++
    }
    const limitMs = durationOf(step.limitMs)
    const slot: Slot = {
      stage: step.stage,
      by: lineOf(step.by, MAX_STEP_BY) ?? UNNAMED.by,
      label: lineOf(step.label, MAX_STEP_LABEL) ?? UNNAMED.label,
      state: 'running',
      startedMs: this.elapsed(),
      ...(limitMs !== undefined && { limitMs })
    }
    const rank = LOAD_STAGES.indexOf(slot.stage)
    const after = this.slots.findIndex((other) => LOAD_STAGES.indexOf(other.stage) > rank)
    this.slots.splice(after < 0 ? this.slots.length : after, 0, slot)
    this.changed()
    return this.handleOf(slot)
  }

  /** The load is over; the first call decides, and nothing changes after it. A step still running is settled, since nothing will end it. */
  end (how: 'loaded' | 'failed'): void {
    if (this.result !== undefined) return
    for (const slot of this.slots) {
      if (slot.state !== 'running') continue
      slot.state = how === 'failed' ? 'failed' : 'skipped'
      if (how === 'failed') slot.detail = 'stopped'
      this.settle(slot)
    }
    this.result = how
    this.endedAt = this.now()
    this.changed()
  }

  /**
   * A file the page asked for after its document, counted on this load while it goes and for `FILES_COUNTED_FOR_MS` after it ended well; the steps
   * themselves never change after the end. A handle that counts nothing when the load is not counting (it failed, the time passed, nobody watches it).
   */
  file (path: string): FileHandle {
    if (!this.countsFiles()) return NO_FILE
    const token = {}
    const named = this.waiting.size < MAX_OPEN_FILES ? lineOf(path, MAX_STEP_LABEL) : undefined
    if (named !== undefined) this.waiting.set(token, named)
    this.counts.asked++
    this.changed()
    let sent = 0
    let over = false
    const end = (how: 'served' | 'failed' | 'cancelled'): void => {
      if (over) return
      over = true
      this.waiting.delete(token)
      if (!this.countsFiles()) return
      this.counts[how]++
      this.lastFileEndedMs = this.elapsed()
      this.changed()
    }
    return {
      received: (total) => {
        if (over || !this.countsFiles() || !Number.isSafeInteger(total) || total <= sent) return
        this.counts.bytes = Math.min(Number.MAX_SAFE_INTEGER, this.counts.bytes + total - sent)
        sent = total
        this.changed()
      },
      done: () => { end('served') },
      failed: () => { end('failed') },
      cancelled: () => { end('cancelled') }
    }
  }

  /** Whether a file asked for now is counted: not once the load failed, nor `FILES_COUNTED_FOR_MS` after it ended well. */
  countsFiles (): boolean {
    return this.result !== 'failed' && (this.result === undefined || this.now() - this.endedAt < FILES_COUNTED_FOR_MS)
  }

  snapshot (): LoadSteps {
    return {
      startedAt: this.startedAt,
      steps: this.slots.map((slot) => ({
        stage: slot.stage,
        by: slot.by,
        label: slot.label,
        state: slot.state,
        ...(slot.detail !== undefined && { detail: slot.detail }),
        ...(slot.fraction !== undefined && { fraction: slot.fraction }),
        startedMs: slot.startedMs,
        ...(slot.endedMs !== undefined && { endedMs: slot.endedMs }),
        ...(slot.limitMs !== undefined && { limitMs: slot.limitMs })
      })),
      ...(this.folded > 0 && { folded: this.folded }),
      ...(this.result !== undefined && { ended: this.result }),
      ...(this.counts.asked > 0 && { files: this.filesSnapshot() })
    }
  }

  private filesSnapshot (): PageFiles {
    const waiting = [...this.waiting.values()].at(-1)
    const { cancelled, ...counts } = this.counts
    return {
      ...counts,
      ...(cancelled > 0 && { cancelled }),
      ...(waiting !== undefined && { waiting }),
      ...(this.lastFileEndedMs !== undefined && { lastEndedMs: this.lastFileEndedMs })
    }
  }

  onChange (listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Milliseconds from the load's start, never negative whatever the clock does. */
  private elapsed (): number {
    return Math.max(0, this.now() - this.startedAt)
  }

  /** A step's end: now, and never before it started. It has no fraction, for it is not going along any more. */
  private settle (slot: Slot): void {
    slot.endedMs = Math.max(slot.startedMs, this.elapsed())
    delete slot.fraction
  }

  private changed (): void {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch {
        // A watcher's bug is the watcher's: it never reaches the load.
      }
    }
  }

  /** The oldest ended step of the content stage, else the oldest ended step; -1 when every step is still going. */
  private foldable (): number {
    const content = this.slots.findIndex((slot) => slot.stage === 'content' && isEnded(slot))
    return content >= 0 ? content : this.slots.findIndex(isEnded)
  }

  private handleOf (slot: Slot): StepHandle {
    const live = (): boolean => this.result === undefined && !isEnded(slot)
    const say = (detail: unknown): void => {
      const line = lineOf(detail, MAX_STEP_DETAIL)
      if (line !== undefined) slot.detail = line
    }
    const finish = (state: 'done' | 'failed' | 'skipped', detail: unknown): void => {
      if (!live()) return
      say(detail)
      slot.state = state
      this.settle(slot)
      this.changed()
    }
    return {
      report: (detail, fraction) => {
        const line = lineOf(detail, MAX_STEP_DETAIL)
        if (!live() || line === undefined) return
        slot.detail = line
        const along = fractionOf(fraction)
        if (along === undefined) delete slot.fraction
        else slot.fraction = along
        this.changed()
      },
      done: (detail) => { finish('done', detail) },
      failed: (detail) => { finish('failed', detail) },
      skipped: (detail) => { finish('skipped', detail) },
      asking: (detail) => {
        if (!live()) return
        say(detail)
        slot.state = 'asking'
        this.changed()
      },
      setLimit: (ms) => {
        const limit = durationOf(ms)
        if (!live() || limit === undefined) return
        slot.limitMs = limit
        this.changed()
      }
    }
  }
}

class Unwatched extends LoadProgress {
  override open (): StepHandle { return NO_HANDLE }
  override file (): FileHandle { return NO_FILE }
  override countsFiles (): boolean { return false }
  override end (): void {}
  override snapshot (): LoadSteps { return { startedAt: 0, steps: [] } }
  override onChange (): () => void { return () => {} }
}

/**
 * Opens `step` on `progress` for the code that runs a load, as a handle none of whose calls can throw: a bug in a `LoadProgress` it is given (a subclass, a
 * double) never changes what the load returns or throws. Undefined when nobody watches the load, which is also when `progress` is `NO_PROGRESS`: a provider is
 * handed a report only for a step that is listed, and the browser asks an installed one for its lines only then (a re-prove, a cross-check,
 * a mount kept in no partition and a load of fixed records are handed `NO_PROGRESS`).
 */
export function openStep (progress: LoadProgress | undefined, step: StepSpec): StepHandle | undefined {
  if (progress === undefined || progress === NO_PROGRESS) return undefined
  let handle: StepHandle
  try {
    handle = progress.open(step)
  } catch {
    return NO_HANDLE
  }
  const quietly = (tell: () => void): void => {
    try {
      tell()
    } catch {
      // The step list is not the load.
    }
  }
  return {
    report: (detail, fraction) => { quietly(() => { handle.report(detail, fraction) }) },
    done: (detail) => { quietly(() => { handle.done(detail) }) },
    failed: (detail) => { quietly(() => { handle.failed(detail) }) },
    skipped: (detail) => { quietly(() => { handle.skipped(detail) }) },
    asking: (detail) => { quietly(() => { handle.asking(detail) }) },
    setLimit: (ms) => { quietly(() => { handle.setLimit(ms) }) }
  }
}

/**
 * Opens a file of the page on `progress` for the code that serves it, as a handle none of whose calls can throw. Undefined when nobody watches the load
 * or it counts no file now.
 */
export function openFile (progress: LoadProgress | undefined, path: string): FileHandle | undefined {
  if (progress === undefined || progress === NO_PROGRESS) return undefined
  let handle: FileHandle
  try {
    handle = progress.file(path)
  } catch {
    return NO_FILE
  }
  const quietly = (tell: () => void): void => {
    try {
      tell()
    } catch {
      // The count of files is not the page's load.
    }
  }
  return { received: (total) => { quietly(() => { handle.received(total) }) }, done: () => { quietly(() => { handle.done() }) }, failed: () => { quietly(() => { handle.failed() }) }, cancelled: () => { quietly(() => { handle.cancelled() }) } }
}

/** A `LoadProgress` for a mount nobody watches (an update check, a cross-check, a page's own fetch of a record): it takes every call and keeps nothing. */
export const NO_PROGRESS: LoadProgress = new Unwatched()
