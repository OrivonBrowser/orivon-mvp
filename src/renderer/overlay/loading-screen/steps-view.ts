// What the loading screen reads from a load's steps, as plain values: the ruler's marks, the step to show, its time and bar, the line of
// what was tried before, and the sentence a screen reader is told. Pure, so every rule is tested without a page.
import type { LoadStage, LoadStep, LoadSteps } from '../../../protocols/resolution/progress.js'

export type MarkState = 'done' | 'current' | 'failed' | 'asking' | 'pending'

export interface RulerMark {
  readonly stage: LoadStage
  readonly heading: string
  readonly state: MarkState
}

/** What the bar under the current step shows: a fraction the source reported, the share of the step's limit gone by, a hairline sliding, or nothing. */
export interface BarView {
  readonly mode: 'fraction' | 'limit' | 'indeterminate' | 'none'
  /** 0 to 100; only the modes that fill. */
  readonly percent: number
}

export interface TriedView {
  readonly text: string
  /** Every step that did not work, one to a line. */
  readonly title: string
}

const HEADINGS: Readonly<Record<LoadStage, string>> = { route: 'Connection', name: 'Name', content: 'Content', page: 'Page' }

const MARK_WORDS: Readonly<Record<MarkState, string>> = { done: 'done', current: 'in progress', failed: 'did not work', asking: 'waiting for you', pending: 'not yet' }

/** What one thing of a stage is called when the person reads that several were tried. */
const TRIED_NOUNS: Readonly<Record<LoadStage, readonly [string, string]>> = {
  route: ['connection', 'connections'],
  name: ['name service', 'name services'],
  content: ['source', 'sources'],
  page: ['attempt', 'attempts']
}

/**
 * Names the stages to draw: the ones every load has, and the connection first when the load needed one. A load that only fetched a page, one
 * served from a mount already made, has nothing to say of the name or the content, so it draws its page alone.
 */
function stagesOf (steps: LoadSteps): LoadStage[] {
  const has = (stage: LoadStage): boolean => steps.steps.some((step) => step.stage === stage)
  const named: LoadStage[] = has('page') && !has('name') && !has('content') ? ['page'] : ['name', 'content', 'page']
  return has('route') ? ['route', ...named] : named
}

const isEnded = (step: LoadStep): boolean => step.state === 'done' || step.state === 'failed' || step.state === 'skipped'

/** The step the screen is about: the last one running or asking; between two steps, the last one listed. */
export function currentStepOf (steps: LoadSteps): LoadStep | undefined {
  return steps.steps.findLast((step) => !isEnded(step)) ?? steps.steps.at(-1)
}

export function markWord (state: MarkState): string {
  return MARK_WORDS[state]
}

/** The stage the load ended failed in: the stage of the last step that failed, unless the walk stopped to ask (that is a question, not a failure). */
function failedStageOf (steps: LoadSteps): LoadStage | undefined {
  if (steps.ended !== 'failed' || steps.steps.some((step) => step.state === 'asking')) return undefined
  return (steps.steps.findLast((step) => step.state === 'failed') ?? steps.steps.at(-1))?.stage
}

/** One mark per stage this load has, in stage order. */
export function rulerOf (steps: LoadSteps): RulerMark[] {
  const current = currentStepOf(steps)
  const failedStage = failedStageOf(steps)
  return stagesOf(steps).map((stage) => ({ stage, heading: HEADINGS[stage], state: markOf(steps.steps.filter((step) => step.stage === stage), stage === failedStage, current?.stage === stage, steps.ended === 'loaded') }))
}

function markOf (own: readonly LoadStep[], failedHere: boolean, holdsCurrent: boolean, loaded: boolean): MarkState {
  if (own.length === 0) return 'pending'
  if (own.some((step) => step.state === 'asking')) return 'asking'
  if (failedHere) return 'failed'
  const settled = own.every(isEnded)
  if (settled && (loaded || own.some((step) => step.state === 'done'))) return 'done'
  // The stage holds the step being shown (a row tried and failed, the next not yet opened, counts); a stage the load moved past with nothing done in it is behind it.
  return holdsCurrent || !settled ? 'current' : 'done'
}

/** Milliseconds `step` has taken: counting while it goes, fixed once it ended, and fixed for a step waiting on the person once the load is over. */
export function elapsedOf (steps: LoadSteps, step: LoadStep, now: number): number {
  if (step.endedMs !== undefined) return Math.max(0, step.endedMs - step.startedMs)
  if (step.state === 'asking' && steps.ended !== undefined) {
    const lastEnd = steps.steps.reduce((most, other) => Math.max(most, other.endedMs ?? other.startedMs), step.startedMs)
    return Math.max(0, lastEnd - step.startedMs)
  }
  return Math.max(0, now - (steps.startedAt + step.startedMs))
}

/** Whether `step`'s time still counts: the screen ticks only for such a step. */
export function isTicking (steps: LoadSteps, step: LoadStep | undefined): boolean {
  return step !== undefined && (step.state === 'running' || (step.state === 'asking' && steps.ended === undefined))
}

/** `0 s`, `4 s`, `1 min 5 s`. */
export function elapsedText (ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000))
  return total < 60 ? `${String(total)} s` : `${String(Math.floor(total / 60))} min ${String(total % 60)} s`
}

const round = (percent: number): number => Math.round(percent * 10) / 10

export function barOf (steps: LoadSteps, step: LoadStep | undefined, elapsedMs: number): BarView {
  if (step === undefined || step.state === 'failed' || (steps.ended === 'failed' && !isTicking(steps, step))) return { mode: 'none', percent: 0 }
  if (step.state === 'running' && step.fraction !== undefined) return { mode: 'fraction', percent: round(Math.min(1, Math.max(0, step.fraction)) * 100) }
  if (step.state === 'running' && step.limitMs !== undefined && step.limitMs > 0) return { mode: 'limit', percent: round(Math.min(100, (elapsedMs / step.limitMs) * 100)) }
  return { mode: 'indeterminate', percent: 0 }
}

/** The line under the step's name: what its doer last said, else what the core says it does. */
export function detailOf (step: LoadStep): string {
  return step.detail ?? step.label
}

/** A duration written in a line ("within 22.6 s", "after 1 min 2 s", "in 5 seconds"), not a size or a count. */
const NAMES_A_TIME = /\d\s*(?:ms|s|sec|seconds?|min|minutes?)\b/i

/** How a step that did not work ended: its own line, with the time it took unless the line already says one. */
const failedWhy = (step: LoadStep): string => {
  const took = elapsedText((step.endedMs ?? step.startedMs) - step.startedMs)
  if (step.detail === undefined) return took
  return NAMES_A_TIME.test(step.detail) ? step.detail : `${step.detail}, ${took}`
}

/**
 * The stage whose failures the line tells: the current step's own. A page being fetched reads the content stage instead, since the
 * rows that did not serve the load fail there and the page step belongs to the one that did.
 */
function triedStageOf (steps: LoadSteps, current: LoadStep): LoadStage {
  const attemptsBefore = steps.steps.some((step) => step.stage === 'page' && step !== current && step.state === 'failed')
  return current.stage === 'page' && !attemptsBefore ? 'content' : current.stage
}

/** The steps that did not work in the stage the line is about, folded ones counted, as one line; nothing when none failed. */
export function triedBefore (steps: LoadSteps, current: LoadStep | undefined): TriedView | undefined {
  if (current === undefined) return undefined
  const stage = triedStageOf(steps, current)
  const failed = steps.steps.filter((step) => step.stage === stage && step !== current && step.state === 'failed')
  const folded = stage === 'content' ? steps.folded ?? 0 : 0
  const count = failed.length + folded
  if (count === 0) return undefined
  const [one, many] = TRIED_NOUNS[stage]
  const latest = failed.at(-1)
  const lines = [...(folded > 0 ? [`${String(folded)} earlier, not listed`] : []), ...failed.map((step) => `${step.by} (${failedWhy(step)})`)]
  if (count === 1 && latest !== undefined) {
    const text = `1 ${one} tried before: ${latest.by} (${failedWhy(latest)})`
    return { text, title: text }
  }
  const text = `${String(count)} ${many} tried before${latest === undefined ? '' : `, latest: ${latest.by} (${failedWhy(latest)})`}`
  return { text, title: lines.join('\n') }
}

/** What a screen reader is told when the stage or the step changes. It names the step, never its time or its latest line. */
export function announcementOf (step: LoadStep): string {
  const where = `${HEADINGS[step.stage]}: ${step.by}, ${step.label}`
  if (step.state === 'asking') return `${where}. Waiting for your answer.`
  if (step.state === 'failed') return `${where}. Did not work.`
  return `${where}.`
}
