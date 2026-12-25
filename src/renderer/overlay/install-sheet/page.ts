// The sheet a page's request to install a package is answered by. Main sends everything that is drawn and enforces the guard, the arrival on Add and
// the second press itself; the page only reports where the pointer and the focus are and which press was made. Cancel has the keyboard first, and Add
// looks not ready for as long as main refuses it.
import type { SheetRow, SheetView } from '../../../main/page-install/sheet-view.js'
import { typeNoun } from '../../pages/integrations/model.js'
import { h, replaceChildren } from '../../pages/shared/dom.js'
import { factLines } from '../../pages/shared/fact-lines.js'
import { grantRow, riskChip } from '../../pages/shared/grant-rows.js'
import { pictureOf } from '../../pages/shared/data-picture.js'
import { checkIcon } from '../../pages/shared/icons.js'
import { letterTile } from '../../pages/shared/letter-tile.js'
import { scoreBadge } from '../../pages/shared/score-badge.js'
import { TYPE_ICONS } from '../../pages/shared/type-icons.js'
import { AGAIN_LABEL, arrivalHint, createArrival } from '../arrival.js'
import type { Overlay, OverlayPage } from '../kit.js'
import { isSheetView } from './view.js'
import './install-sheet.css'

function typeRow (row: Extract<SheetRow, { kind: 'type' }>): HTMLElement {
  const glyph = TYPE_ICONS[row.type]()
  glyph.classList.add('grant-icon')
  glyph.setAttribute('aria-hidden', 'true')
  const text = h('span', { className: 'row-message', textContent: typeNoun(row.type) })
  if (row.names.length > 0) text.append(h('span', { className: 'row-detail', textContent: row.names.join(', ') }))
  return h('li', { className: 'row type-row' }, glyph, text)
}

function grantLine (row: Extract<SheetRow, { kind: 'grant' }>): HTMLElement {
  const chip = riskChip(row.risk)
  return grantRow(row.icon, row.words, false, chip ?? h('span'), row.detail)
}

function changeLine (row: Extract<SheetRow, { kind: 'change' }>): HTMLElement {
  return h('li', { className: 'row' }, h('span', { className: 'row-message', textContent: row.words }))
}

/** The line about the hash, with the short hash in a span of its own so it moves to the next line whole instead of breaking in the middle. */
function hashLine (line: string): HTMLElement {
  const at = line.lastIndexOf(' ')
  return h('p', { className: 'is-hash' }, line.slice(0, at + 1), h('span', { className: 'is-hash-value', textContent: line.slice(at + 1) }))
}

export const installSheetPage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const root = h('div', { className: 'install-sheet', tabIndex: -1 })
    root.setAttribute('role', 'alertdialog')
    content.append(root)
    let armTimer: ReturnType<typeof setTimeout> | undefined
    let pressedTimer: ReturnType<typeof setTimeout> | undefined
    let guardMs = 0
    let drawing = 0
    let current: SheetView | undefined
    let addButton: HTMLElement | undefined
    let arrival: ReturnType<typeof createArrival> | undefined
    let hint: HTMLElement | undefined

    /** Add shows its own label again: no second press came in time, or the pointer left, or the guard started over. */
    function restoreLabel (): void {
      clearTimeout(pressedTimer)
      if (addButton === undefined || current === undefined) return
      addButton.classList.remove('pressed')
      addButton.style.minWidth = ''
      addButton.textContent = current.button
    }

    function showHint (text: string): void {
      if (hint !== undefined) hint.textContent = text
    }

    // Main refuses Add inside the guard, counting from the report that the sheet is drawn and from the last press made before Add was armed; the page
    // holds its button back for as long too, and starts that timer from main's word so it never ends before main's does.
    function arm (): void {
      clearTimeout(armTimer)
      arrival?.restarted()
      restoreLabel()
      showHint('')
      root.classList.add('arming')
      armTimer = setTimeout(() => { root.classList.remove('arming') }, guardMs)
    }
    function reportDrawn (): void {
      clearTimeout(armTimer)
      root.classList.add('arming')
      const mine = ++drawing
      void overlay.request({ type: 'drawn' }).then(() => { if (mine === drawing) arm() }, () => { if (mine === drawing) arm() })
    }
    overlay.onEvent((event) => {
      const kind = typeof event === 'object' && event !== null ? (event as { type?: unknown }).type : undefined
      if (kind === 'arm') arm()
      if (kind === 'hint' && current !== undefined) showHint(arrivalHint(current.twice !== undefined))
      if (kind === 'pressed') {
        const { ms } = event as { ms?: unknown }
        if (addButton === undefined || typeof ms !== 'number') return
        // The shorter label must not pull the button out from under the pointer: leaving it would take the first press back.
        addButton.style.minWidth = `${String(addButton.offsetWidth)}px`
        addButton.classList.add('pressed')
        addButton.textContent = AGAIN_LABEL
        clearTimeout(pressedTimer)
        pressedTimer = setTimeout(restoreLabel, ms)
      }
    })
    // Every press in the sheet is told to main, which starts the guard over for one that comes before Add is armed; the click count says a double click.
    root.addEventListener('mousedown', (event) => { void overlay.request({ type: 'press', detail: event.detail }) }, true)

    function draw (view: SheetView): void {
      current = view
      guardMs = view.guardMs
      const picture = pictureOf(view.picture)
      const tile = picture === undefined ? letterTile(view.name, 'is-tile') : h('img', { className: 'is-tile', src: picture, alt: '', draggable: false })
      if (picture !== undefined) tile.addEventListener('error', () => { tile.replaceWith(letterTile(view.name, 'is-tile')) }, { once: true })
      const by = h('p', { className: 'is-by' }, h('bdi', { textContent: view.byline }), view.verified && h('span', { className: 'is-verified' }, checkIcon(), 'Verified publisher'))
      const rows = view.rows.map((row) => row.kind === 'type' ? typeRow(row) : row.kind === 'change' ? changeLine(row) : grantLine(row))
      const cancel = h('button', { type: 'button', className: 'btn', textContent: 'Cancel', onclick: () => { void overlay.request({ type: 'answer', answer: 'cancel' }) } })
      const add = h('button', { type: 'button', className: 'btn primary', textContent: view.button })
      addButton = add
      // Add is armed only by the pointer or the keyboard's focus arriving on it once the guard is over: a pointer that rested on it through the guard arms nothing.
      arrival = createArrival({
        send: (type) => {
          if (type === 'enter') showHint('')
          void overlay.request({ type })
        },
        isArming: () => root.classList.contains('arming'),
        left: restoreLabel
      })
      const arrived = arrival
      add.addEventListener('pointerenter', arrived.arrive)
      // A click focuses the button too; only the keyboard's focus is an arrival, or a press would arm the button it is the first press on.
      add.addEventListener('focus', () => { if (add.matches(':focus-visible')) arrived.arrive() })
      add.addEventListener('pointerleave', arrived.leave)
      add.addEventListener('blur', arrived.leave)
      // The press is sent whatever the guard says: main counts one that comes too soon as a reason to start the guard over.
      add.addEventListener('click', (event) => { void overlay.request({ type: 'answer', answer: 'add', detail: event.detail }) })
      root.setAttribute('aria-labelledby', 'is-title')
      root.setAttribute('aria-describedby', 'is-rows')
      hint = h('p', { className: 'is-hint', role: 'status' })
      replaceChildren(root,
        h('div', { className: 'is-head' },
          tile,
          h('div', { className: 'is-who' },
            h('h1', { className: 'sheet-title', id: 'is-title' }, h('bdi', { textContent: view.title })),
            by,
            view.badge !== undefined && h('p', { className: 'is-score' }, scoreBadge(view.badge)),
            h('p', { className: 'is-package', textContent: view.packageLine }),
            view.change !== undefined && h('p', { className: 'is-change', textContent: view.change }))),
        factLines(view.facts, 'is'),
        h('div', { className: 'is-body' },
          h('p', { className: 'is-heading', textContent: view.heading }),
          view.nothingNew ? h('p', { className: 'is-nothing', id: 'is-rows', textContent: 'Nothing new to allow.' }) : h('ul', { className: 'is-rows', id: 'is-rows' }, ...rows),
          view.note !== undefined && h('p', { className: 'is-note', textContent: view.note })),
        h('div', { className: 'is-foot' },
          h('p', { className: 'is-asked', textContent: view.askedBy }),
          hashLine(view.hashLine)),
        view.losses.length > 0 && h('div', { className: 'is-losses' }, ...view.losses.map((line) => h('p', { textContent: line }))),
        view.twice !== undefined && h('p', { className: 'is-twice', textContent: view.twice }),
        h('div', { className: 'btn-row' }, cancel, add),
        hint)
      cancel.focus()
      reportDrawn()
    }

    return {
      shown (payload) {
        if (!isSheetView(payload)) { overlay.close(); return }
        draw(payload)
      }
    }
  }
}
