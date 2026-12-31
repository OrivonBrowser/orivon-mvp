import type { TabState } from '../../main/shell/tabs.js'
import type { ShellState } from '../../main/shell/tabs.js'
import { h } from '../pages/shared/dom.js'
import { fileIcon, warningIcon } from '../pages/shared/icons.js'
import { handleAddressCopy } from './address-copy.js'
import { formatAddress } from './address-format.js'
import { createAddressSelect } from './address-select.js'
import { drawPageWindowAddress, pageWindowAddress } from './page-window-address.js'
import type { ChromeContext, ChromeModule } from './context.js'
import { must } from './context.js'

/** How far a press may travel and still be a click. */
const DRAG_PX = 5

const INSECURE_TITLE = 'This site does not use a secure connection. Do not enter passwords or card numbers.'

const FILE_TITLE = 'A file on this computer. It was not fetched from the web, and Orivon cannot check it.'

/** What follows an address the tab is still loading (`TabState.addressPending`): the page below it is not that address's yet. */
export const PENDING_NOTE = 'Loading'

/** The connection mark, or nothing: a warning only for plain http to a public host. A secure connection is not drawn as
 * a third glyph beside the shield and the site button: the site button's title says it, and so does its popover. */
function markFor (tab: TabState): HTMLElement | undefined {
  if (tab.connection === 'insecure') {
    return h('span', { className: 'address-mark insecure', title: INSECURE_TITLE, ariaLabel: `Not secure. ${INSECURE_TITLE}` },
      warningIcon(), h('span', { className: 'address-mark-label', ariaHidden: 'true' }, 'Not secure'))
  }
  if (tab.connection === 'file') {
    return h('span', { className: 'address-mark file', title: FILE_TITLE, ariaLabel: `Local file. ${FILE_TITLE}` },
      fileIcon(), h('span', { className: 'address-mark-label', ariaHidden: 'true' }, 'Local file'))
  }
  return undefined
}

/** What the unfocused address bar shows over the input: the connection mark and the address in two tones. The
 * input keeps the real value and stays under it, so typing, pasting, copying and tests all still act on it. */
export function createAddressDisplay (): ChromeModule {
  let display: HTMLElement | undefined
  let field: HTMLElement | undefined
  const inPageWindow = (): boolean => document.documentElement.dataset['pageWindow'] === 'true'
  /** Draws the address again for the room there is now. */
  let refit: (() => void) | undefined

  function renderPageWindow (tab: TabState, box: HTMLElement, shown: HTMLElement): void {
    const host = h('span', { dir: 'ltr' })
    const text = h('div', { className: 'address-popup-host' }, host)
    shown.replaceChildren(...[markFor(tab), text].filter((node): node is HTMLElement => node !== undefined))
    box.dataset['elided'] = 'true'
    const address = tab.written === undefined ? pageWindowAddress(tab.displayUrl === '' ? 'about:blank' : tab.displayUrl) : tab.written.before + tab.written.name
    refit = () => { drawPageWindowAddress(text, address, document.querySelector<HTMLElement>('#web3-mark')) }
    refit()
  }

  function render (state: ShellState, ctx: ChromeContext): void {
    if (display === undefined || field === undefined) return
    const tab = ctx.activeTab()
    if (tab !== undefined && inPageWindow()) { renderPageWindow(tab, field, display); return }
    // An address a typed search is still loading is drawn in the dim tone, with a note: the page below it is the one the tab is leaving.
    const pending = tab?.addressPending === true
    display.dataset['pending'] = String(pending)
    if (tab === undefined || tab.isNewTab || tab.displayUrl === '') {
      field.dataset['elided'] = 'false'
      display.replaceChildren()
      return
    }
    const parts = formatAddress(tab.displayUrl, { full: state.showFullUrl === true, ...(tab.written === undefined ? {} : { written: tab.written }) })
    // What comes before the site's own name (a scheme, a subdomain) is shortened from its left, and what comes after from its
    // right, so the name itself is always in view.
    const nameAt = parts.findIndex((part) => part.fixed === true)
    const text = h('span', { className: 'address-text', ariaHidden: 'true' },
      ...parts.map((part, index) => {
        if (part.tone === 'strong') return h('span', { className: part.fixed === true ? 'address-host fixed' : 'address-host' }, part.text)
        if (nameAt !== -1 && index < nameAt) return h('span', { className: 'address-rest lead' }, h('bdo', { dir: 'ltr' }, part.text))
        return h('span', { className: 'address-rest' }, part.text)
      }))
    const note = pending ? h('span', { className: 'address-note' }, PENDING_NOTE) : undefined
    display.replaceChildren(...[markFor(tab), text, note].filter((node): node is HTMLElement => node !== undefined))
    field.dataset['elided'] = 'true'
  }

  return {
    name: 'addressDisplay',
    init: (ctx) => {
      const input = must(document.querySelector<HTMLInputElement>('#address'), '#address missing')
      // The input and the display share one box, so the display is sized by the room the input has.
      const box = h('div', { className: 'address-field' })
      input.before(box)
      box.append(input)
      display = h('div', { id: 'address-display', className: 'address-display' })
      box.append(display)
      field = box
      box.dataset['elided'] = 'false'
      // The room changes with the window's width, and with the Web3 mark arriving or leaving.
      if (inPageWindow()) new ResizeObserver(() => { refit?.() }).observe(box)

      // A press on the mark is a press on the bar: it has a tooltip, so it takes pointer events the text does not.
      display.addEventListener('mousedown', (event) => {
        event.preventDefault()
        input.focus()
        input.select()
      })

      // The first press on the bar selects the whole address and a second places the caret; Tab and the shortcuts select
      // too. A window refocus is not an entry: it keeps the caret where it was (address-select.ts).
      const entry = createAddressSelect()
      input.addEventListener('blur', () => { entry.blur(document.activeElement === input) })
      let pressedAt = { x: 0, y: 0 }
      let pressedBlurred = false
      input.addEventListener('mousedown', (event) => {
        pressedAt = { x: event.clientX, y: event.clientY }
        pressedBlurred = document.activeElement !== input
        entry.pointerDown(!pressedBlurred)
      })
      input.addEventListener('mouseup', (event) => {
        // The field keeps its old selection while unfocused, so a click and a drag are told apart by the pointer's travel.
        const dragged = Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) > DRAG_PX
        if (!entry.pointerUp(dragged)) return
        event.preventDefault()
        input.select()
      })
      input.addEventListener('focus', () => {
        if (entry.focus()) input.select()
        // The field holds its last selection while unfocused, and a press inside it would drag that text rather than select: the focus a press gives comes first, so the selection is cleared there.
        else if (pressedBlurred) input.setSelectionRange(input.value.length, input.value.length)
        pressedBlurred = false
      })
      input.addEventListener('keydown', () => { entry.keyDown() })
      // Ctrl+C and the field's menu both end in a copy event here.
      input.addEventListener('copy', (event) => { handleAddressCopy(input, event, (name, payload) => ctx.shell.act(name, payload)) })
      // Ctrl+L and a paste from the context menu reach the field with no key press in it.
      input.addEventListener('select', () => { entry.entered() })
      input.addEventListener('input', () => { entry.entered() })
      // Escape gives the page's address back, hands the bar to the display and the keyboard to the page. A key another
      // feature already used (closing a list under the bar), or one an input method is composing with, is not a request to leave.
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
        input.blur()
        void ctx.shell.act('pane.leave', { to: 'page' })
      })
    },
    render
  }
}
