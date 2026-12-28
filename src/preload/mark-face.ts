// What the watcher draws into one `<orivon-mark>` element: a span it makes itself, with a closed shadow root, holding the
// mark as every other surface draws it (the shared stylesheet and `paintLook`) and nothing the page chose. The root is on the
// span and never on the element, because a page can register the tag as a custom element first and read a root on the
// element through `ElementInternals`, or pre-fill one with a declarative closed root that `attachShadow` adopts without an
// error. The span is the browser's: the watcher checks it is still in its element and draws a fresh one when it is not.
import type { MarkGrade, MarkSize } from '../contracts/index.js'
import type { MarkDraw } from '../trust/mark-draw.js'
import { MARK_LABELS } from '../trust/web3-mark.js'
import { paintAddedMark, paintLook } from '../renderer/pages/shared/mark-look.js'
import marksCss from '../renderer/pages/shared/web3-marks.css?raw'

/** What the watcher asks of a drawn element; a test stands its own in. */
export interface Face {
  /** Whether the span is still in its element, and the one the watcher made. */
  readonly intact: () => boolean
  /** Draws a fresh span in the element, for one the page removed or moved. */
  readonly rebuild: () => void
  readonly draw: (draw: MarkDraw, size: MarkSize) => void
  /** Takes the drawing back, for an element whose subject changed and whose answer has not come. */
  readonly clear: () => void
  readonly pulse: () => void
}

const LABEL_OF: Readonly<Record<MarkGrade, string>> = { web3: MARK_LABELS.web3, web25: MARK_LABELS.web25, web2: MARK_LABELS.web2, unscored: MARK_LABELS.unscored }

/**
 * Nothing here depends on the result: a rule in the span's `:host` can be read by the page through `getComputedStyle`.
 * A Web? mark's warning is not in the result, so it is not the page's to measure, and a mark does not move when a warning
 * arrives: the shared sheet's "!" adds its gap, width and margin to the mark (5 + 14 - 2 pixels), so a mark with none ends in
 * an empty item that takes the same room less the row's own gap (17 - 6).
 */
export const FACE_CSS = `
:host { display: block; }
.row { display: flex; align-items: center; gap: 6px; width: 100%; height: 100%; overflow: hidden; }
.row:not(.warns)::after { content: ''; flex: none; width: 11px; }
.row > .web3-mark { flex: none; }
.row > .web3-mark[hidden] { display: none; }
@keyframes pulse { 0% { outline: 2px solid var(--tone); outline-offset: 0; } 100% { outline: 2px solid transparent; outline-offset: 9px; } }
button.web3-mark.pulsing { animation: pulse 700ms ease-out 3; }
`

/**
 * The sheet every mark of the document adopts, made on the first draw. A constructable sheet is set from script and is neither
 * an element nor a fetch, so a page's Content-Security-Policy that refuses inline styles does not apply to it, as it does to a
 * `<style>` element written into the root. `replaceSync` ignores an `@import`, and the shared sheet has none.
 */
let sheet: CSSStyleSheet | undefined
function faceSheet (): CSSStyleSheet {
  if (sheet === undefined) {
    sheet = new CSSStyleSheet()
    sheet.replaceSync(`${marksCss}\n${FACE_CSS}`)
  }
  return sheet
}

/** The span has the page's element as its parent and carries the attribute the guard sheet names. */
const holds = (host: Element, span: Element, attr: string): boolean => {
  if (span.parentNode !== host || !span.hasAttribute(attr)) return false
  // A second child with the attribute is the page's own, put in front of the browser's, or one an earlier drawing left behind.
  for (const child of Array.from(host.children)) if (child !== span && child.hasAttribute(attr)) return false
  return true
}

export function createFace (host: HTMLElement, attr: string, onPress: () => void): Face {
  let span: HTMLSpanElement | undefined
  let row: HTMLElement | undefined
  let button: HTMLButtonElement | undefined
  let chip: HTMLElement | undefined
  let drawn: { draw: MarkDraw, size: MarkSize } | undefined

  function build (): void {
    span?.remove()
    for (const old of Array.from(host.children)) if (old.hasAttribute(attr)) old.remove()
    span = document.createElement('span')
    span.setAttribute(attr, '')
    const root = span.attachShadow({ mode: 'closed' })
    root.adoptedStyleSheets = [faceSheet()]
    button = document.createElement('button')
    button.type = 'button'
    button.className = 'web3-mark'
    chip = document.createElement('span')
    chip.className = 'web3-mark'
    chip.hidden = true
    row = document.createElement('div')
    row.className = 'row'
    row.append(button, chip)
    root.append(row)
    // A press counts when it is the person's: a click, and the Enter and Space that a button turns into one, are trusted; a script's are not.
    button.addEventListener('click', (event) => { if (event.isTrusted) onPress() })
    host.append(span)
  }

  function paint (draw: MarkDraw, size: MarkSize): void {
    if (row === undefined || button === undefined || chip === undefined) return
    const small = size === 's'
    button.classList.toggle('small', small)
    chip.classList.toggle('small', small)
    button.dataset['mark'] = LABEL_OF[draw.mark]
    if (draw.warned) button.dataset['warned'] = 'true'
    else delete button.dataset['warned']
    row.classList.toggle('warns', draw.warned)
    button.textContent = LABEL_OF[draw.mark]
    paintLook(button, draw.look?.graded, draw.look?.by)
    button.title = draw.words
    button.setAttribute('aria-label', draw.words)
    paintAddedMark(chip, draw.look)
  }

  return {
    intact: () => span !== undefined && holds(host, span, attr),
    rebuild: () => { build(); if (drawn !== undefined) paint(drawn.draw, drawn.size) },
    draw: (draw, size) => {
      if (span === undefined || !holds(host, span, attr)) build()
      drawn = { draw, size }
      paint(draw, size)
    },
    clear: () => {
      drawn = undefined
      span?.remove()
      span = undefined
    },
    pulse: () => {
      if (button === undefined) return
      button.classList.remove('pulsing')
      void button.getBoundingClientRect()
      button.classList.add('pulsing')
    }
  }
}
