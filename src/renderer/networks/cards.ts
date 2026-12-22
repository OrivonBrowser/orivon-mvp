// Draws the Available networks cards from the view main sends, and nothing else. Each card is built once and
// updated in place on every push (main sends one every two seconds for the figures), so a switch or a link that has the
// keyboard keeps it and nothing flickers. Every text goes in through textContent, never markup.

import type { NetworkCard, NetworksView } from '../../main/networks/networks-view.js'
import { serviceMark, vettedIcon } from '../pages/shared/service-icon.js'
import { createSwitch } from '../pages/shared/grant-rows.js'

interface Drawn {
  readonly root: HTMLElement
  /** The service's mark beside the name; hidden for a card with none, and when the file does not load. */
  readonly mark: HTMLImageElement
  readonly does: HTMLElement
  readonly status: HTMLElement
  readonly control: HTMLButtonElement
  readonly note: HTMLElement
  /** Only on a card that failed: it asks main for a report about the failure. */
  readonly report: HTMLButtonElement
  readonly metrics: HTMLElement
  /** What the metrics list holds now, so an unchanged list is not drawn again. */
  shown: string
  /** The address the mark shows, so the same one is not set again on every push. */
  markSrc: string
}

function element<K extends keyof HTMLElementTagNameMap> (tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export interface NetworkCards {
  update: (view: NetworksView) => void
}

export function createNetworkCards (container: HTMLElement, onSwitch: (id: string, on: boolean) => void, onReport: (id: string) => void): NetworkCards {
  const drawn = new Map<string, Drawn>()

  function build (card: NetworkCard): Drawn {
    const root = element('section', 'card')
    root.setAttribute('role', 'listitem')
    root.dataset['id'] = card.id
    const status = element('span', 'card-status')
    const control = createSwitch(card.on, card.disabled, (next) => { onSwitch(card.id, next) })
    control.setAttribute('aria-label', card.name)
    const mark = element('img', 'card-mark')
    mark.alt = ''
    mark.hidden = true
    mark.addEventListener('error', () => { mark.hidden = true })
    const head = element('div', 'card-head')
    head.append(mark, element('h2', 'card-name', card.name), status, control)
    const note = element('p', 'card-note')
    const report = element('button', 'card-report', 'Report this problem')
    report.type = 'button'
    report.hidden = true
    report.addEventListener('click', () => { onReport(card.id) })
    const metrics = element('dl', 'metrics')
    const does = element('p', 'card-does')
    root.append(head, does, note, report, metrics)
    return { root, mark, does, status, control, note, report, metrics, shown: '', markSrc: '' }
  }

  function fill (entry: Drawn, card: NetworkCard): void {
    const src = serviceMark(card.icon) ?? vettedIcon(card.iconUrl) ?? ''
    if (src !== entry.markSrc) {
      entry.markSrc = src
      if (src === '') entry.mark.removeAttribute('src')
      else entry.mark.src = src
      entry.mark.hidden = src === ''
    }
    entry.does.textContent = card.does
    entry.does.hidden = card.does === ''
    entry.status.textContent = card.status
    entry.status.dataset['tone'] = card.tone
    entry.control.disabled = card.disabled
    entry.control.setAttribute('aria-checked', String(card.on))
    entry.control.classList.toggle('on', card.on)
    entry.note.hidden = card.note === undefined
    entry.note.textContent = card.note ?? ''
    entry.report.hidden = card.tone !== 'bad'
    const key = JSON.stringify(card.metrics)
    if (key === entry.shown) return
    entry.shown = key
    entry.metrics.replaceChildren(...card.metrics.flatMap((metric) => [element('dt', '', metric.label), element('dd', '', metric.value)]))
  }

  return {
    update: (view) => {
      for (const [id, entry] of drawn) {
        if (view.cards.some((card) => card.id === id)) continue
        entry.root.remove()
        drawn.delete(id)
      }
      for (const card of view.cards) {
        let entry = drawn.get(card.id)
        if (entry === undefined) {
          entry = build(card)
          drawn.set(card.id, entry)
        }
        fill(entry, card)
      }
      // Appending a node that is already a child moves it, so this puts the cards in the order main sent without drawing any again.
      container.append(...view.cards.flatMap((card) => drawn.get(card.id)?.root ?? []))
    }
  }
}
