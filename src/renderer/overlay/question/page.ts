// The panel every question is drawn in. Main sends the whole question on each
// show and enforces the guard itself, counting from the page's report that the
// question is drawn and from the last key pressed in the panel; the page only
// names a button. A consent question starts focus on the panel, never a
// button; a guarded button looks disabled for the guard's length.
import { h, replaceChildren } from '../../pages/shared/dom.js'
import { grantIcon, isGrantIconKind } from '../../grant-icons.js'
import type { Overlay, OverlayPage } from '../kit.js'
import type { QuestionView } from '../../../main/shell/question/question-spec.js'
import { createArrival } from './arrival.js'
import { displayOrder, isPageQuestion, isQuestionView, primaryIndex } from './view.js'
import './question.css'

/** What a double-press button says once it has been pressed and waits for the second press. */
const AGAIN_LABEL = 'Press again'

/** What the band above the title of a highest-risk question says. */
const RISK_BAND = 'Highest risk'

/** What a press on a double-press button that is not armed is answered with. */
const HINT = 'Move the pointer off the button and back onto it (or Tab away and back), then press it twice.'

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
    /** The ids of the rows switched on, in the order main offered them. */
    const switchedOn = new Set<string>()
    let pressedTimer: ReturnType<typeof setTimeout> | undefined
    const buttonFor = (index: number): HTMLElement | null => root.querySelector<HTMLElement>(`[data-button="${String(index)}"]`)

    /** A double-press button shows its own label again: no second press came in time, or the pointer left. */
    function restoreLabel (index: number): void {
      clearTimeout(pressedTimer)
      const button = buttonFor(index)
      if (button === null || showing === undefined) return
      button.classList.remove('pressed')
      button.textContent = showing.buttons[index] ?? ''
    }

    overlay.onEvent((event) => {
      const kind = typeof event === 'object' && event !== null ? (event as { type?: unknown }).type : undefined
      if (kind === 'arm') {
        arm()
        showHint('')
        for (const index of showing?.doublePress ?? []) restoreLabel(index)
      }
      if (kind === 'hint') showHint(HINT)
      if (kind === 'pressed') {
        const { button: index, ms } = event as { button?: unknown, ms?: unknown }
        const button = typeof index === 'number' ? buttonFor(index) : null
        if (button === null || typeof index !== 'number' || typeof ms !== 'number') return
        button.classList.add('pressed')
        button.textContent = AGAIN_LABEL
        clearTimeout(pressedTimer)
        pressedTimer = setTimeout(() => { restoreLabel(index) }, ms)
      }
    })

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

    /** One row per thing the question asks for: its icon, its words, and a switch. Switching grants nothing by itself; a button does. */
    function choiceRows (view: QuestionView): HTMLElement | undefined {
      if (view.choices === undefined) return undefined
      const note = view.choicesNote === undefined ? undefined : h('p', { className: 'q-note' }, view.choicesNote)
      const showNote = (): void => { if (note !== undefined) note.hidden = (view.choices ?? []).every((choice) => switchedOn.has(choice.id)) }
      const items = view.choices.map((choice) => {
        const control = h('button', { type: 'button', className: `q-switch${switchedOn.has(choice.id) ? ' on' : ''}` }, h('span', { className: 'q-switch-thumb' }))
        control.setAttribute('role', 'switch')
        control.setAttribute('aria-checked', String(switchedOn.has(choice.id)))
        control.setAttribute('aria-label', choice.message)
        control.dataset['choice'] = choice.id
        control.addEventListener('click', () => {
          // A click or key meant for the page, landing as the panel appears, must not decide anything.
          if (root.classList.contains('arming')) return
          if (switchedOn.has(choice.id)) switchedOn.delete(choice.id)
          else switchedOn.add(choice.id)
          const on = switchedOn.has(choice.id)
          control.classList.toggle('on', on)
          control.setAttribute('aria-checked', String(on))
          showNote()
          void overlay.request({ type: 'switched', id: view.id, chosen: [...switchedOn] })
        })
        const icon = isGrantIconKind(choice.icon) ? grantIcon(choice.icon) : undefined
        return h('li', { className: `q-choice${choice.warning === true ? ' warning' : ''}` }, icon, h('span', { className: 'q-choice-text' }, h('span', { className: 'q-choice-message' }, choice.message), choice.detail === undefined ? undefined : h('span', { className: 'q-choice-detail' }, choice.detail)), control)
      })
      if (note !== undefined) showNote()
      return h('div', { className: 'q-choices' }, h('ul', { className: 'q-choice-list' }, ...items), note)
    }

    function draw (view: QuestionView): void {
      // The panel is built afresh at every show, so main holds the switches and hands them back as each row's `on`.
      showing = view
      switchedOn.clear()
      for (const choice of view.choices ?? []) if (choice.on === true) switchedOn.add(choice.id)
      arrivals = []
      clearTimeout(pressedTimer)
      const page = isPageQuestion(view.kind)
      let text: HTMLInputElement | undefined
      let tick: HTMLInputElement | undefined
      const answer = (button: number): void => {
        if (view.guarded.includes(button) && root.classList.contains('arming')) return
        void overlay.request({
          id: view.id,
          button,
          ...(text === undefined ? {} : { text: text.value }),
          ...(tick === undefined ? {} : { checkbox: tick.checked }),
          ...(view.choices === undefined ? {} : { chosen: (view.choices ?? []).filter((choice) => switchedOn.has(choice.id)).map((choice) => choice.id) })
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
      if (view.checkboxLabel !== undefined) tick = h('input', { type: 'checkbox' })
      const buttons = displayOrder(view.buttons, view.cancelId).map((index) => {
        const button = h('button', {
          type: 'button',
          className: `btn${index === primaryIndex(view.buttons, view.cancelId) ? ' primary' : ''}${view.guarded.includes(index) ? ' guarded' : ''}`,
          onclick: () => { answer(index) }
        }, view.buttons[index] ?? '')
        button.dataset['button'] = String(index)
        if (view.doublePress.includes(index)) watchArrival(view.id, index, button)
        return button
      })
      root.className = `q ${page ? 'q-page' : 'q-browser'}${view.warning !== false ? ' q-warning' : ''}${view.warning === 'highest' ? ' q-highest' : ''}${view.choices === undefined ? '' : ' q-with-choices'}`
      root.dataset['kind'] = view.kind
      root.setAttribute('aria-labelledby', 'q-message')
      root.setAttribute('aria-describedby', 'q-detail')
      replaceChildren(root,
        view.warning === 'highest' && h('p', { className: 'q-risk-band', role: 'note' }, RISK_BAND),
        h('p', { className: 'origin q-origin' }, page ? `${view.origin ?? 'This page'} says` : view.origin ?? ''),
        view.title !== undefined && h('h1', { className: 'sheet-title q-title' }, view.title),
        h('p', { className: 'q-message', id: 'q-message' }, view.message),
        choiceRows(view),
        view.detail !== undefined && h('p', { className: 'q-detail', id: 'q-detail' }, view.detail),
        text,
        tick !== undefined && h('label', { className: 'check q-check' }, tick, h('span', null, view.checkboxLabel ?? '')),
        h('div', { className: 'btn-row' }, ...buttons),
        view.doublePress.length > 0 && h('p', { className: 'q-detail q-hint', role: 'status' }))
      if (!page && view.origin === undefined) root.querySelector('.q-origin')?.remove()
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
