// The mode control in the frame of an agent's panel: a button that names the mode the agent is in, and a menu of the modes under it, each with the line that says
// what it changes. The words come from main with the frame, and the loosest mode is marked in both the button and the menu. The button opens the menu, Up and Down
// move, Enter or Space chooses, Escape closes it and the focus returns to the button. It only names the mode the person chose: main decides what that does.
import { h } from '../../pages/shared/dom.js'
import { checkIcon, chevronDownIcon, warningIcon } from '../../pages/shared/icons.js'
import { moveSelection } from './rows.js'
import type { ModesMeta } from './shown.js'

export interface ModeMenu {
  /** In the frame, beside Stop. */
  readonly button: HTMLButtonElement
  /** Under the frame, over the panel's body. */
  readonly list: HTMLElement
  /** The modes now in force, or none when the frame has no mode control. */
  update: (modes: ModesMeta | undefined) => void
  isOpen: () => boolean
  close: (focusButton: boolean) => void
}

/** `toggled` hears the menu open and close, so main can lift the guest's view that would cover it. */
export function createModeMenu (choose: (mode: string) => void, toggled: (open: boolean) => void): ModeMenu {
  let modes: ModesMeta | undefined
  let active = ''
  const label = h('span', { className: 'sp-mode-label' })
  const button = h('button', { type: 'button', className: 'btn small sp-mode-button' }, label, h('span', { className: 'sp-chevron' }, chevronDownIcon()))
  button.setAttribute('aria-haspopup', 'menu')
  button.setAttribute('aria-expanded', 'false')
  button.hidden = true
  const items = h('ul', { className: 'sp-mode-items', role: 'menu', ariaLabel: 'Agent mode' })
  items.tabIndex = -1
  const list = h('div', { className: 'sp-mode-list' }, items)
  list.hidden = true

  const isOpen = (): boolean => !list.hidden
  const ids = (): string[] => modes?.options.map((option) => option.id) ?? []

  function markActive (): void {
    for (const item of items.children) item.classList.toggle('active', (item as HTMLElement).dataset['mode'] === active)
    const el = [...items.children].find((item) => (item as HTMLElement).dataset['mode'] === active)
    if (el === undefined) items.removeAttribute('aria-activedescendant')
    else items.setAttribute('aria-activedescendant', el.id)
  }

  function render (): void {
    if (modes === undefined) return
    const { current } = modes
    const now = modes.options.find((option) => option.id === current)
    label.textContent = now?.label ?? ''
    button.dataset['mode'] = current
    button.classList.toggle('loose', now?.loose === true)
    button.setAttribute('aria-label', `Agent mode: ${now?.label ?? ''}`)
    button.title = now === undefined ? '' : `${now.label}: ${now.line}`
    items.replaceChildren(...modes.options.map((option) => {
      const on = option.id === current
      const el = h('li', { className: option.loose === true ? 'sp-mode-item loose' : 'sp-mode-item', id: `sp-mode-${option.id}`, role: 'menuitemradio' },
        h('span', { className: 'sp-mode-mark' }, on ? checkIcon() : null),
        h('span', { className: 'sp-mode-text' },
          h('span', { className: 'sp-mode-name' }, option.loose === true ? warningIcon() : null, option.label),
          h('span', { className: 'sp-mode-line' }, option.line)))
      el.setAttribute('aria-checked', String(on))
      el.dataset['mode'] = option.id
      el.addEventListener('click', () => { pick(option.id) })
      // The press must not take the focus from the menu: the menu closes when it loses it.
      el.addEventListener('mousedown', (event) => { event.preventDefault() })
      return el
    }))
    markActive()
  }

  function close (focusButton: boolean): void {
    const was = isOpen()
    list.hidden = true
    if (was) toggled(false)
    button.setAttribute('aria-expanded', 'false')
    if (focusButton) button.focus()
  }

  function open (): void {
    if (modes === undefined) return
    active = modes.current
    list.hidden = false
    toggled(true)
    button.setAttribute('aria-expanded', 'true')
    markActive()
    items.focus()
  }

  function pick (id: string): void {
    const same = id === modes?.current
    close(true)
    if (!same) choose(id)
  }

  // Pressing the button keeps the focus in an open menu: the menu closes when it loses the focus, and the click that ends the press would then open it again.
  button.addEventListener('mousedown', (event) => { if (isOpen()) event.preventDefault() })
  button.addEventListener('click', () => { if (isOpen()) close(true); else open() })
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (!isOpen()) open()
  })
  items.addEventListener('keydown', (event) => {
    const moves: Record<string, 'up' | 'down' | 'first' | 'last'> = { ArrowDown: 'down', ArrowUp: 'up', Home: 'first', End: 'last' }
    const how = moves[event.key]
    if (how !== undefined) {
      event.preventDefault()
      active = moveSelection(ids(), active, how) ?? active
      markActive()
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      pick(active)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(true)
    } else if (event.key === 'Tab') {
      close(false)
    }
  })
  // Leaving the menu any other way closes it, so it is never left open behind what is focused next.
  items.addEventListener('blur', () => { setTimeout(() => { if (isOpen() && !list.contains(document.activeElement)) close(false) }, 0) })

  return {
    button,
    list,
    isOpen,
    close,
    update (next) {
      modes = next
      button.hidden = next === undefined
      if (next === undefined) {
        close(false)
        return
      }
      render()
    }
  }
}
