// The search box above the index: as the person types, the integrations that match are listed under the box, and one opens its page. It searches what the
// page already holds, so a keystroke asks main for nothing. The box is made once and kept across redraws, so what is typed survives a change made elsewhere.
// A combobox: the arrow keys move through the results without leaving the box, Enter opens, Escape closes.
import { h, replaceChildren } from '../../shared/dom.js'
import { searchGlassIcon } from '../../shared/icons.js'
import { moveActive, searchIntegrations } from '../index-search.js'
import type { SearchResult } from '../index-search.js'
import type { TypeFacts } from '../index-model.js'
import type { IntegrationType, PageContext } from '../types.js'

export interface IntegrationSearch {
  readonly element: HTMLElement
  /** Gives the box what to search and where to go; a query already typed is searched again. */
  update: (ctx: Pick<PageContext, 'snapshot' | 'packages' | 'navigate'>) => void
}

const LIST_ID = 'pwo-results'
const optionId = (at: number): string => `pwo-result-${String(at)}`
const WORDS = {
  placeholder: 'Search integrations',
  results: 'Integration results',
  none: 'No integration matches'
}
const moreWords = (more: number): string => `${String(more)} more ${more === 1 ? 'integration matches' : 'integrations match'}`

export function integrationSearch (types: ReadonlyMap<IntegrationType, TypeFacts>): IntegrationSearch {
  let ctx: Pick<PageContext, 'snapshot' | 'packages' | 'navigate'> | undefined
  let result: SearchResult = { hits: [], more: 0 }
  let active = -1
  let open = false

  const input = h('input', { className: 'pwo-input', type: 'search', placeholder: WORDS.placeholder, autocomplete: 'off', spellcheck: false })
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-label', WORDS.placeholder)
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', LIST_ID)
  input.setAttribute('aria-expanded', 'false')
  const list = h('ul', { className: 'pwo-list', id: LIST_ID })
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', WORDS.results)
  const tail = h('div', { className: 'pwo-rmore' })
  const none = h('div', { className: 'pwo-none', textContent: WORDS.none })
  const panel = h('div', { className: 'pwo-res', hidden: true }, list, tail, none)
  const live = h('p', { className: 'visually-hidden', role: 'status' })
  live.setAttribute('aria-live', 'polite')
  const element = h('div', { className: 'pwo-srch' }, h('label', { className: 'pwo-sbox' }, searchGlassIcon(), input), panel, live)

  const typeLabel = (type: IntegrationType): string => types.get(type)?.label ?? type

  /** Opens the page of the result at `at`, and clears the box: it is the person's way into the registry, not a filter they leave on. */
  const choose = (at: number): void => {
    const hit = result.hits[at]
    if (hit === undefined || ctx === undefined) return
    input.value = ''
    close()
    search()
    ctx.navigate(hit.path)
  }

  const showing = (): boolean => open && input.value.trim() !== ''

  function close (): void {
    open = false
    active = -1
    draw()
  }

  function draw (): void {
    const shown = showing()
    panel.hidden = !shown
    input.setAttribute('aria-expanded', String(shown))
    if (active >= 0 && shown) input.setAttribute('aria-activedescendant', optionId(active))
    else input.removeAttribute('aria-activedescendant')
    const items = result.hits.map((hit, at) => {
      const item = h('li', { className: at === active ? 'pwo-ri active' : 'pwo-ri', id: optionId(at) },
        h('span', { className: 'pwo-rg' }, types.get(hit.type)?.icon()),
        h('span', { className: 'pwo-rtext' }, h('span', { className: 'pwo-rn', textContent: hit.name }), h('span', { className: 'pwo-rm', textContent: hit.meta })))
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(at === active))
      // The box keeps the keyboard while a result is pressed.
      item.addEventListener('mousedown', (event) => { event.preventDefault() })
      item.addEventListener('click', () => { choose(at) })
      return item
    })
    replaceChildren(list, ...items)
    tail.hidden = result.more === 0
    tail.textContent = result.more === 0 ? '' : moreWords(result.more)
    none.hidden = !shown || result.hits.length > 0
    if (shown) live.textContent = result.hits.length === 0 ? WORDS.none : `${String(result.hits.length + result.more)} ${result.hits.length + result.more === 1 ? 'result' : 'results'}`
    else live.textContent = ''
  }

  function search (): void {
    result = ctx === undefined ? { hits: [], more: 0 } : searchIntegrations(input.value, ctx.snapshot.rows, ctx.packages.cards, typeLabel)
    if (active >= result.hits.length) active = -1
    draw()
  }

  input.addEventListener('input', () => { open = true; active = -1; search() })
  input.addEventListener('keydown', (event) => {
    const key = event.key
    if ((key === 'ArrowDown' || key === 'ArrowUp') && input.value.trim() !== '') {
      event.preventDefault()
      open = true
      active = moveActive(active, result.hits.length, key)
      draw()
      document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' })
    } else if (key === 'Enter' && showing() && result.hits.length > 0) {
      event.preventDefault()
      choose(Math.max(active, 0))
    } else if (key === 'Escape' && showing()) {
      // Closes the list; the next Escape is the page's.
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  })
  element.addEventListener('focusout', (event) => {
    if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget)) close()
  })
  element.addEventListener('focusin', () => { if (input.value.trim() !== '' && !open) { open = true; draw() } })

  return {
    element,
    update: (next) => {
      ctx = next
      search()
    }
  }
}
