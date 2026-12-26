// What shows over a page while its protocol loads it: a title and the address, then, once the verifier host has said how the load goes, a
// ruler of its stages, the step it is on with the time it has taken and a thin bar. Main sends every string; the page has no button and
// asks for nothing. Rationale: ../../../main/loading-screen/README.md Design notes.
import type { LoadingScreenView } from '../../../main/loading-screen/loading-screen-overlay.js'
import type { LoadSteps } from '../../../protocols/resolution/progress.js'
import { h } from '../../pages/shared/dom.js'
import type { OverlayPage } from '../kit.js'
import { shortenAddress } from '../sad-tab/address.js'
import { announcementOf, barOf, currentStepOf, detailOf, elapsedOf, elapsedText, isTicking, markWord, rulerOf, triedBefore } from './steps-view.js'
import type { RulerMark } from './steps-view.js'
import './loading-screen.css'

/** What fits on one line of the column at its width. */
const ADDRESS_FIT = 44

/** How often the time and the bar move. */
const TICK_MS = 1000

export function isLoadingScreenView (value: unknown): value is LoadingScreenView {
  if (typeof value !== 'object' || value === null) return false
  const { title, detail, address, busy, by } = value as Record<string, unknown>
  return typeof title === 'string' && typeof detail === 'string' && typeof address === 'string' && typeof busy === 'boolean' && (by === undefined || typeof by === 'string')
}

function isLoadSteps (value: unknown): value is LoadSteps {
  if (typeof value !== 'object' || value === null) return false
  const { startedAt, steps } = value as { startedAt?: unknown, steps?: unknown }
  return typeof startedAt === 'number' && Array.isArray(steps)
}

/** The view and the steps of a show; the steps are the load's as main holds them, and absent until the verifier host has said any. */
function shownOf (payload: unknown): { view: LoadingScreenView, steps: LoadSteps | undefined } | undefined {
  if (!isLoadingScreenView(payload)) return undefined
  const { steps } = payload as { steps?: unknown }
  return { view: payload, steps: isLoadSteps(steps) ? steps : undefined }
}

/** Main sends this when a scheme it learned changes what the address reads. */
function viewOfEvent (event: unknown): LoadingScreenView | undefined {
  if (typeof event !== 'object' || event === null) return undefined
  const { type, view } = event as { type?: unknown, view?: unknown }
  return type === 'view' && isLoadingScreenView(view) ? view : undefined
}

/** Main sends this each time the verifier host reports the load again. */
function stepsOfEvent (event: unknown): LoadSteps | undefined {
  if (typeof event !== 'object' || event === null) return undefined
  const { type, steps } = event as { type?: unknown, steps?: unknown }
  return type === 'steps' && isLoadSteps(steps) ? steps : undefined
}

/** Main sends this when the cover closes: the view stays, hidden, for the next load. */
function isStopEvent (event: unknown): boolean {
  return typeof event === 'object' && event !== null && (event as { type?: unknown }).type === 'stop'
}

/** Writes only what changed, so a node a reader or a tick does not concern is never touched. */
function setText (node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text
}

function setTitle (node: HTMLElement, text: string): void {
  if (node.title !== text) node.title = text
}

interface StageItem {
  readonly item: HTMLElement
  readonly word: HTMLElement
}

export const loadingScreenPage: OverlayPage = {
  mount (content, overlay) {
    const title = h('p', { className: 'loading-screen-title' })
    const address = h('p', { className: 'loading-screen-address' })
    const byline = h('p', { className: 'loading-screen-byline' })
    const ruler = h('ol', { className: 'loading-screen-ruler' })
    const by = h('span', { className: 'loading-screen-by' })
    const elapsed = h('span', { className: 'loading-screen-elapsed' })
    const step = h('p', { className: 'loading-screen-step' }, by, elapsed)
    const detail = h('p', { className: 'loading-screen-detail' })
    const fill = h('span', { className: 'loading-screen-fill' })
    const bar = h('div', { className: 'loading-screen-bar', ariaHidden: 'true' }, h('span', { className: 'loading-screen-slide' }), fill)
    const tried = h('p', { className: 'loading-screen-tried' })
    // The only live region: it holds a sentence that changes with the stage or the step, and never with a tick or a new line.
    const announce = h('p', { className: 'visually-hidden loading-screen-announce', role: 'status' })
    announce.setAttribute('aria-live', 'polite')
    announce.setAttribute('aria-atomic', 'true')
    const column = h('div', { className: 'loading-screen' }, title, address, byline, ruler, step, detail, bar, tried)
    column.dataset['mode'] = 'plain'
    bar.setAttribute('data-mode', 'indeterminate')
    // Beside the column, not in it: the column says it is busy, and a busy region holds back what a reader is told of it.
    content.append(column, announce)

    let view: LoadingScreenView | undefined
    let steps: LoadSteps | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    /** The load is still moving, so the time wants counting. */
    let counting = false
    /** Main closed the cover: the time stands still until the next show. */
    let stopped = false
    let stages: StageItem[] = []
    let stageKey = ''
    let announcedKey = ''

    const say = (key: string, text: string): void => {
      if (key === announcedKey) return
      announcedKey = key
      setText(announce, text)
    }

    const drawRuler = (marks: readonly RulerMark[]): void => {
      const key = marks.map((mark) => mark.stage).join()
      if (key !== stageKey) {
        stageKey = key
        stages = marks.map(() => ({
          item: h('li', { className: 'loading-screen-stage' }),
          word: h('span', { className: 'visually-hidden' })
        }))
        marks.forEach((mark, index) => {
          const own = stages[index]
          if (own === undefined) return
          own.item.append(h('span', { className: 'loading-screen-mark', ariaHidden: 'true' }), h('span', { className: 'loading-screen-stage-name' }, mark.heading), own.word)
        })
        ruler.replaceChildren(...stages.map((own) => own.item))
      }
      marks.forEach((mark, index) => {
        const own = stages[index]
        if (own === undefined) return
        own.item.dataset['stage'] = mark.stage
        own.item.dataset['state'] = mark.state
        setText(own.word, markWord(mark.state))
      })
    }

    /** The time and the bar: the only things that move between two reports of the load. */
    const paintTime = (): void => {
      if (view === undefined || steps === undefined) return
      const current = currentStepOf(steps)
      if (current === undefined) return
      const taken = elapsedOf(steps, current, Date.now())
      setText(elapsed, elapsedText(taken))
      const shape = barOf(steps, current, taken)
      bar.hidden = !view.busy || shape.mode === 'none'
      if (bar.getAttribute('data-mode') !== shape.mode) bar.setAttribute('data-mode', shape.mode)
      fill.style.setProperty('width', shape.mode === 'fraction' || shape.mode === 'limit' ? `${String(shape.percent)}%` : '')
    }

    /** Counts while the load moves and the cover is up: a warm cover is hidden between two loads and has nobody to tell the time to. */
    const keepTicking = (wanted?: boolean): void => {
      if (wanted !== undefined) counting = wanted
      const run = counting && !stopped
      if (run && timer === undefined) timer = setInterval(paintTime, TICK_MS)
      if (!run && timer !== undefined) {
        clearInterval(timer)
        timer = undefined
      }
    }

    const draw = (): void => {
      if (view === undefined) return
      column.setAttribute('aria-busy', String(view.busy))
      setText(title, view.title)
      setTitle(address, view.address)
      setText(address, shortenAddress(view.address, ADDRESS_FIT))
      const current = steps === undefined ? undefined : currentStepOf(steps)
      if (steps === undefined || current === undefined) {
        // Until the verifier host has said how the load goes: the protocol's own line and a bar sliding.
        column.dataset['mode'] = 'plain'
        byline.hidden = view.by === undefined
        setText(byline, view.by === undefined ? '' : `by ${view.by}`)
        ruler.hidden = true
        step.hidden = true
        tried.hidden = true
        bar.hidden = !view.busy
        bar.setAttribute('data-mode', 'indeterminate')
        fill.style.setProperty('width', '')
        detail.hidden = view.detail === ''
        setText(detail, view.detail)
        setTitle(detail, '')
        say(`plain ${view.title} ${view.detail}`, view.detail === '' ? view.title : `${view.title}. ${view.detail}`)
        keepTicking(false)
        return
      }
      column.dataset['mode'] = 'steps'
      byline.hidden = true
      ruler.hidden = false
      step.hidden = false
      detail.hidden = false
      drawRuler(rulerOf(steps))
      setText(by, current.by)
      setTitle(by, current.by)
      setText(detail, detailOf(current))
      setTitle(detail, detailOf(current))
      const before = triedBefore(steps, current)
      tried.hidden = before === undefined
      setText(tried, before?.text ?? '')
      setTitle(tried, before?.title ?? '')
      say(`${current.stage} ${current.by} ${current.label} ${current.state}`, announcementOf(current))
      paintTime()
      keepTicking(isTicking(steps, current))
    }

    overlay.onEvent((event) => {
      if (isStopEvent(event)) {
        stopped = true
        keepTicking()
        return
      }
      const learned = viewOfEvent(event)
      if (learned !== undefined) {
        view = learned
        draw()
        return
      }
      const reported = stepsOfEvent(event)
      if (reported === undefined) return
      steps = reported
      draw()
    })
    return {
      shown (payload) {
        const next = shownOf(payload)
        if (next === undefined) { overlay.close(); return }
        stopped = false
        view = next.view
        steps = next.steps
        draw()
      }
    }
  }
}
