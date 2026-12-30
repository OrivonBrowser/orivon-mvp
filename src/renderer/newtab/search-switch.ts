// The search box's two controls: the switch at its start, which shows the engine of each mode with the one in use highlighted, and the pill at its end, which
// names the mode. A press of either puts the whole browser's searches in the other mode; main answers with the change, which every open new tab draws.
import { faviconElement, path, svg } from '../icons.js'
import { MODE_MARK, readSearch, switchLabel } from './search-switch-model.js'
import type { PageEngine, PageSearch } from './search-switch-model.js'

export interface SearchSwitchShell {
  getSearch: () => Promise<unknown>
  onSearchChanged: (listener: () => void) => void
  toggleSearchMode: () => void
}

export interface SearchSwitchParts {
  /** Carries `data-search-mode` once main has answered: the style sheet keeps the controls' room, and shows them, by it. */
  readonly form: HTMLElement
  readonly button: HTMLButtonElement
  readonly pill: HTMLButtonElement
}

/** Lucide's `arrow-left-right` (ISC licence, https://lucide.dev), as the other hand-drawn icons here are. */
function switchIcon (): SVGSVGElement {
  const icon = svg('0 0 24 24')
  icon.classList.add('search-switch-arrows')
  icon.append(path('M8 3 4 7l4 4', '2'), path('M4 7h16', '2'), path('m16 21 4-4-4-4', '2'), path('M20 17H4', '2'))
  return icon
}

function engineSlot (mode: 'web2' | 'web3'): HTMLSpanElement {
  const slot = document.createElement('span')
  slot.className = 'search-engine'
  slot.dataset['mode'] = mode
  return slot
}

/** Draws the engine of a slot: its own icon, or the globe for one that carries none and for a mode with no engine on. An icon already there is left alone, so a switch of the mode decodes nothing again. */
function engineDrawer (slot: HTMLSpanElement): (engine: PageEngine | null) => void {
  let drawn: string | null | undefined
  return (engine) => {
    const icon = engine?.iconUrl ?? null
    if (icon !== drawn) slot.replaceChildren(faviconElement(icon))
    drawn = icon
  }
}

/** Draws the switch and the pill and keeps them in step while the page is open; resolves once the first answer is drawn. */
export async function startSearchSwitch (shell: SearchSwitchShell, { form, button, pill }: SearchSwitchParts): Promise<void> {
  const web2 = engineSlot('web2')
  const web3 = engineSlot('web3')
  button.append(web2, switchIcon(), web3)
  const drawWeb2 = engineDrawer(web2)
  const drawWeb3 = engineDrawer(web3)
  const draw = (search: PageSearch): void => {
    const label = switchLabel(search)
    drawWeb2(search.web2)
    drawWeb3(search.web3)
    pill.textContent = MODE_MARK[search.mode]
    pill.dataset['mark'] = MODE_MARK[search.mode]
    for (const control of [button, pill]) {
      control.title = label
      control.setAttribute('aria-label', label)
      control.setAttribute('aria-pressed', String(search.mode === 'web3'))
    }
    form.dataset['searchMode'] = search.mode
  }
  let latest = 0
  const refresh = async (): Promise<void> => {
    const turn = ++latest
    let search: PageSearch | null = null
    try {
      search = readSearch(await shell.getSearch())
    } catch {}
    // Another answer came while this one was awaited: it is the one to show.
    if (turn === latest && search !== null) draw(search)
  }
  for (const control of [button, pill]) {
    // The field keeps the keyboard through a click, so a switch does not interrupt what is being typed.
    control.addEventListener('mousedown', (event) => { event.preventDefault() })
    control.addEventListener('click', () => { shell.toggleSearchMode() })
  }
  shell.onSearchChanged(() => { void refresh() })
  await refresh()
}
