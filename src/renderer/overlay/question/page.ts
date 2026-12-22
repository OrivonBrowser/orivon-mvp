// The panel every question is drawn in. Main sends the whole question on each
// show and enforces the guard itself, counting from the page's report that the
// question is drawn and from the last key pressed in the panel; the page only
// names a button. A consent question starts focus on the panel, never a
// button; a guarded button looks disabled for the guard's length.
import { h, replaceChildren } from '../../pages/shared/dom.js'
import { grantIcon, isGrantIconKind } from '../../grant-icons.js'
import { AGAIN_LABEL, arrivalHint, createArrival } from '../arrival.js'
import type { Overlay, OverlayPage } from '../kit.js'
import type { QuestionView } from '../../../main/shell/question/question-spec.js'
import { factLines } from '../../pages/shared/fact-lines.js'
import { amountControl, heldBy, linkRow, optionList, riskChip, scoreBadge, titleIcon, type AmountControl, type OptionList } from './rows.js'
import { displayOrder, filledIndex, isPageQuestion, isQuestionView, isRoom, primaryIndex } from './view.js'
import './question.css'

/** What the band above the title of a highest-risk question says. */
const RISK_BAND = 'Highest risk'

export const questionPage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const root = h('div', { className: 'q', tabIndex: -1 })
    root.setAttribute('role', 'alertdialog')
    content.append(root)
    let armTimer: ReturnType<typeof setTimeout> | undefined
    let guardMs = 0
    let drawing = 0
    let arrivals: Array<ReturnType<typeof createArrival>> = []

    /** Buttons look not ready, and a guarded one is not sent, for the guard's length from now. */
    function arm (): void {
      clearTimeout(armTimer)
      for (const arrival of arrivals) arrival.restarted()
      if (guardMs <= 0) return
      root.classList.add('arming')
      armTimer = setTimeout(() => { root.classList.remove('arming') }, guardMs)
    }

    /** Main starts its clock when it takes this report, so the page's own look-ready timer starts from the reply, never before it. Every question reports, guarded or not: it is how main knows the question is on screen. */
    function reportDrawn (id: string): void {
      clearTimeout(armTimer)
      if (guardMs > 0) root.classList.add('arming')
      const mine = ++drawing
      void overlay.request({ type: 'drawn', id }).then(() => { if (mine === drawing) arm() }, () => { if (mine === drawing) arm() })
    }

    let showing: QuestionView | undefined
    /** The tick of the question's checkbox, kept across a redraw of the same question: main holds the rows and the pick, and this is the one answer it does not. */
    let ticked: { readonly id: string, readonly checked: boolean } | undefined
    /** The buttons that are, or may become, double-press ones: each is watched for the pointer and the focus arriving on it. */
    let watched: readonly number[] = []
    let options: OptionList | undefined
    /** The ids of the rows switched on, in the order main offered them. */
    const switchedOn = new Set<string>()
    /** The number boxes of the rows that have one, by the row's id: read again at every press, so a number typed a moment before it is in the answer. */
    const amounts = new Map<string, AmountControl>()
    /** The answer buttons by their index, so they can be held while a number box holds text no number can be read from. */
    const answerButtons = new Map<number, HTMLElement>()
    let pressedTimer: ReturnType<typeof setTimeout> | undefined
    const buttonFor = (index: number): HTMLElement | null => root.querySelector<HTMLElement>(`[data-button="${String(index)}"]`)

    /** Why the button `index` waits, if it does: a box that is on holds text that is no whole number. The way out is never held. */
    const heldNow = (index: number): string | undefined => showing === undefined ? undefined : heldBy(index, showing.cancelId, [...amounts.values()].map((control) => control.problem()))

    /** A held button looks not ready and says why to the pointer and to a reader of the page, and nothing is granted by pressing it. */
    function holdAnswers (): void {
      for (const [index, button] of answerButtons) {
        const why = heldNow(index)
        button.classList.toggle('held', why !== undefined)
        if (why === undefined) {
          button.removeAttribute('aria-disabled')
          button.removeAttribute('title')
        } else {
          button.setAttribute('aria-disabled', 'true')
          button.title = why
        }
      }
    }

    /** The tallest the card may be, as main works it out from the window; without one, the panel's own largest height (question.css). */
    function setRoom (room: number | undefined): void {
      if (room === undefined) root.style.removeProperty('--q-room')
      else root.style.setProperty('--q-room', `${String(Math.floor(room))}px`)
    }

    /** A double-press button shows its own label again: no second press came in time, or the pointer left. */
    function restoreLabel (index: number): void {
      clearTimeout(pressedTimer)
      const button = buttonFor(index)
      if (button === null || showing === undefined) return
      button.classList.remove('pressed')
      button.style.minWidth = ''
      button.textContent = showing.buttons[index] ?? ''
    }

    overlay.onEvent((event) => {
      const kind = typeof event === 'object' && event !== null ? (event as { type?: unknown }).type : undefined
      if (kind === 'arm') {
        arm()
        showHint('')
        for (const index of watched) restoreLabel(index)
      }
      if (kind === 'double') {
        const { buttons, note } = event as { buttons?: unknown, note?: unknown }
        if (showing === undefined || !Array.isArray(buttons) || !buttons.every((index) => typeof index === 'number') || typeof note !== 'string') return
        // A switch moved: a button that is not a double-press one now shows its own label, and the line says which are.
        showing = { ...showing, doublePress: buttons as number[], doubleNote: note }
        for (const index of watched) if (!buttons.includes(index)) restoreLabel(index)
        showHint('')
        showDoubleNote(note)
      }
      if (kind === 'hint') showHint(arrivalHint(true))
      if (kind === 'redraw') {
        // The same question with words or a list that changed while it was open: drawn again as at a show, and the guard starts over with it.
        const { view } = event as { view?: unknown }
        if (isQuestionView(view) && view.id === showing?.id) draw(view)
      }
      if (kind === 'room') {
        const { room } = event as { room?: unknown }
        if (typeof room === 'number' && isRoom(room)) setRoom(room)
      }
      if (kind === 'pressed') {
        const { button: index, ms } = event as { button?: unknown, ms?: unknown }
        const button = typeof index === 'number' ? buttonFor(index) : null
        if (button === null || typeof index !== 'number' || typeof ms !== 'number') return
        // The shorter label must not pull the button out from under the pointer: leaving it would take the first press back.
        button.style.minWidth = `${String(button.offsetWidth)}px`
        button.classList.add('pressed')
        button.textContent = AGAIN_LABEL
        clearTimeout(pressedTimer)
        pressedTimer = setTimeout(() => { restoreLabel(index) }, ms)
      }
    })

    /** The line above the buttons that says which of them need two presses and why; an empty text clears it. */
    function showDoubleNote (text: string): void {
      const line = root.querySelector('.q-double')
      if (line !== null) line.textContent = text
    }

    /** The line under the buttons that says why a press did nothing; an empty text clears it. */
    function showHint (text: string): void {
      const line = root.querySelector('.q-hint')
      if (line !== null) line.textContent = text
    }

    /** Tells main when the pointer or the focus arrives on a double-press button, and when it leaves: main arms it only then, after the guard. */
    function watchArrival (id: string, index: number, button: HTMLElement): void {
      const arrival = createArrival({
        send: (type) => {
          if (type === 'enter') showHint('')
          void overlay.request({ type, id, button: index })
        },
        isArming: () => root.classList.contains('arming'),
        left: () => { restoreLabel(index) }
      })
      arrivals.push(arrival)
      // A pointer that rested on the button through the guard has to leave and enter again: entering is what arms it.
      button.addEventListener('pointerenter', arrival.arrive)
      // A click focuses the button too; only the keyboard's focus is an arrival, or a press would arm the button it is the first press on.
      button.addEventListener('focus', () => { if (button.matches(':focus-visible')) arrival.arrive() })
      button.addEventListener('pointerleave', arrival.leave)
      button.addEventListener('blur', arrival.leave)
    }

    /** The switch of one row. A click or key meant for the page, landing as the panel appears, must not decide anything. */
    function switchControl (view: QuestionView, id: string, label: string, changed: () => void): HTMLElement {
      const control = h('button', { type: 'button', className: `q-switch${switchedOn.has(id) ? ' on' : ''}` }, h('span', { className: 'q-switch-thumb' }))
      control.setAttribute('role', 'switch')
      control.setAttribute('aria-checked', String(switchedOn.has(id)))
      control.setAttribute('aria-label', label)
      control.dataset['choice'] = id
      control.addEventListener('click', () => {
        if (root.classList.contains('arming')) return
        if (switchedOn.has(id)) switchedOn.delete(id)
        else switchedOn.add(id)
        const on = switchedOn.has(id)
        control.classList.toggle('on', on)
        control.setAttribute('aria-checked', String(on))
        changed()
        void overlay.request({ type: 'switched', id: view.id, chosen: [...switchedOn] })
      })
      return control
    }

    /** One row per thing the question asks for: its icon, its words, its risk, and a switch. Switching grants nothing by itself; a button does. */
    function choiceRows (view: QuestionView): HTMLElement | undefined {
      if (view.choices === undefined) return undefined
      const note = view.choicesNote === undefined ? undefined : h('p', { className: 'q-note' }, view.choicesNote)
      const showNote = (): void => {
        if (note !== undefined) note.hidden = (view.choices ?? []).every((choice) => switchedOn.has(choice.id))
        // A row switched off asks nothing, so its number waits, greyed, until the row is switched on again.
        for (const [id, control] of amounts) control.setEnabled(switchedOn.has(id))
      }
      const items = view.choices.map((choice) => {
        const control = choice.fixed === true ? undefined : switchControl(view, choice.id, choice.message, showNote)
        if (choice.amount !== undefined) amounts.set(choice.id, amountControl(choice.amount, `${choice.message}: ${choice.amount.before} ${choice.amount.after}`.trim(), (value) => { void overlay.request({ type: 'amount', id: view.id, choice: choice.id, value }) }, holdAnswers))
        const icon = isGrantIconKind(choice.icon) ? grantIcon(choice.icon) : undefined
        const text = h('span', { className: 'q-choice-text' }, h('span', { className: 'q-choice-message' }, choice.message), choice.tag === undefined ? undefined : h('span', { className: 'q-choice-tag' }, choice.tag), choice.detail === undefined ? undefined : h('span', { className: 'q-choice-detail' }, choice.detail), amounts.get(choice.id)?.element)
        return h('li', { className: `q-choice${choice.warning === true ? ' warning' : ''}${choice.fixed === true ? ' fixed' : ''}` }, icon, text, choice.risk === undefined ? undefined : riskChip(choice.risk), control)
      })
      showNote()
      return h('div', { className: 'q-choices' }, h('ul', { className: 'q-choice-list' }, ...items), note)
    }

    /** The title, with the image main vetted beside it when the question is the browser's own and has one. */
    function titleRow (view: QuestionView, page: boolean): HTMLElement | undefined {
      if (view.title === undefined) return undefined
      const title = h('h1', { className: 'sheet-title q-title' }, view.title)
      const icon = page ? undefined : titleIcon(view.icon)
      return icon === undefined ? title : h('div', { className: 'q-title-row' }, icon, title)
    }

    function draw (view: QuestionView): void {
      // The panel is built afresh at every show, so main holds the switches and hands them back as each row's `on`.
      showing = view
      switchedOn.clear()
      amounts.clear()
      answerButtons.clear()
      for (const choice of view.choices ?? []) if (choice.on === true || choice.fixed === true) switchedOn.add(choice.id)
      watched = [...new Set([...view.doublePress, ...view.doublePressWhenRisky])]
      options = view.options === undefined ? undefined : optionList(view.options, (id) => { void overlay.request({ type: 'picked', id: view.id, option: id }) }, () => root.classList.contains('arming'))
      arrivals = []
      clearTimeout(pressedTimer)
      const page = isPageQuestion(view.kind)
      let text: HTMLInputElement | undefined
      let tick: HTMLInputElement | undefined
      const answer = (button: number): void => {
        if (view.guarded.includes(button) && root.classList.contains('arming')) return
        // A number box that holds text no number can be read from is shown the person, not swapped for the default: nothing is granted until it is fixed.
        if (heldNow(button) !== undefined) {
          [...amounts.values()].find((control) => control.problem() !== undefined)?.focus()
          return
        }
        void overlay.request({
          id: view.id,
          button,
          ...(text === undefined ? {} : { text: text.value }),
          ...(tick === undefined ? {} : { checkbox: tick.checked }),
          ...(view.choices === undefined ? {} : { chosen: (view.choices ?? []).filter((choice) => switchedOn.has(choice.id)).map((choice) => choice.id) }),
          ...(options === undefined ? {} : { option: options.selected() }),
          ...(amounts.size === 0 ? {} : { amounts: Object.fromEntries([...amounts].map(([id, control]) => [id, control.value()])) })
        })
      }
      if (view.input !== undefined) {
        // As long as main takes an answer: longer, OK would be refused with nothing on screen to say why.
        text = h('input', { type: 'text', className: 'q-input', value: view.input.initial, maxLength: view.input.max })
        text.setAttribute('aria-label', view.message)
        text.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter') return
          const accept = primaryIndex(view.buttons, view.cancelId)
          if (accept >= 0) answer(accept)
        })
      }
      if (view.checkboxLabel !== undefined) {
        const box = h('input', { type: 'checkbox' })
        box.checked = ticked?.id === view.id && ticked.checked
        // A pointer or key that lands while the panel arms must not tick the box: a redraw can put it where a button was a moment ago. A click on its label and Space on the box both arrive here as the box's own click.
        box.addEventListener('click', (event) => { if (root.classList.contains('arming')) event.preventDefault() })
        box.addEventListener('change', () => { ticked = { id: view.id, checked: box.checked } })
        tick = box
      }
      const buttons = displayOrder(view.buttons, view.cancelId).map((index) => {
        const button = h('button', {
          type: 'button',
          className: `btn${index === filledIndex(view) ? ' primary' : ''}${view.guarded.includes(index) ? ' guarded' : ''}`,
          onclick: () => { answer(index) }
        }, view.buttons[index] ?? '')
        button.dataset['button'] = String(index)
        answerButtons.set(index, button)
        if (watched.includes(index)) watchArrival(view.id, index, button)
        return button
      })
      setRoom(view.room)
      root.className = `q ${page ? 'q-page' : 'q-browser'}${view.warning !== false ? ' q-warning' : ''}${view.warning === 'highest' ? ' q-highest' : ''}${view.choices === undefined ? '' : ' q-with-choices'}`
      root.dataset['kind'] = view.kind
      root.setAttribute('aria-labelledby', 'q-message')
      root.setAttribute('aria-describedby', 'q-detail')
      // The words scroll when the card is taller than the room the window leaves it; the answers under them never do.
      replaceChildren(root,
        view.warning === 'highest' && h('p', { className: 'q-risk-band', role: 'note' }, RISK_BAND),
        h('div', { className: 'q-body' },
          h('div', { className: 'q-head' }, h('p', { className: 'origin q-origin' }, page ? `${view.origin ?? 'This page'} says` : view.origin ?? ''), view.badge === undefined || page ? undefined : scoreBadge(view.badge)),
          titleRow(view, page),
          view.risk === undefined ? h('p', { className: 'q-message', id: 'q-message' }, view.message) : h('div', { className: 'q-message-row' }, h('p', { className: 'q-message', id: 'q-message' }, view.message), riskChip(view.risk)),
          factLines(view.facts, 'q'),
          view.link === undefined ? undefined : linkRow(view.link, () => { if (!root.classList.contains('arming')) void overlay.request({ type: 'link', id: view.id }) }),
          choiceRows(view),
          options !== undefined && view.optionsLabel !== undefined && h('p', { className: 'q-options-label' }, view.optionsLabel),
          options?.element,
          view.detail !== undefined && h('p', { className: 'q-detail', id: 'q-detail' }, view.detail),
          text,
          tick !== undefined && h('label', { className: 'check q-check' }, tick, h('span', null, view.checkboxLabel ?? ''))),
        h('div', { className: 'q-foot' },
          watched.length > 0 && h('p', { className: 'q-double', role: 'status' }, view.doubleNote),
          h('div', { className: 'btn-row' }, ...buttons),
          watched.length > 0 && h('p', { className: 'q-detail q-hint', role: 'status' })))
      if (!page && view.origin === undefined) root.querySelector('.q-origin')?.remove()
      if (root.querySelector('.q-head')?.childElementCount === 0) root.querySelector('.q-head')?.remove()
      holdAnswers()
      guardMs = view.guarded.length > 0 ? view.guardMs : 0
      reportDrawn(view.id)
      if (view.focus === 'dialog') root.focus()
      else if (text !== undefined) { text.focus(); text.select() }
      else root.querySelector<HTMLElement>(`[data-button="${view.focus}"]`)?.focus()
    }

    return {
      shown (payload) {
        if (!isQuestionView(payload)) { overlay.close(); return }
        draw(payload)
      }
    }
  }
}
