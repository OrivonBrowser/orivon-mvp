// Draws the installed integrations that do not work, under the node cards: a name, what it is, why it does not work, a link to
// report the failure when one was noted, and a button into the Integrations page; an integration that waits for the person to
// accept its publisher has Review and Remove instead.
// Cards are updated in place on every push and dropped when the integration works again; the whole group is hidden while none
// shows. Every text goes in through textContent, never markup.

import type { IntegrationCard } from '../../main/networks/networks-view.js'
import { serviceMark } from '../pages/shared/service-icon.js'

interface Drawn {
  readonly root: HTMLElement
  /** The mark of a built-in row beside the name; hidden for an installed integration, and when the file does not load. */
  readonly mark: HTMLImageElement
  readonly name: HTMLElement
  readonly type: HTMLElement
  readonly state: HTMLElement
  readonly report: HTMLElement
  readonly open: HTMLElement
  readonly importPhrase: HTMLElement
  readonly stopActions: HTMLElement
}

function element<K extends keyof HTMLElementTagNameMap> (tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export interface IntegrationCards {
  update: (cards: readonly IntegrationCard[]) => void
}

/** `group` is the whole section, shown only while a card is; `list` holds the cards. `onAction` hears of Review, Remove and Import a recovery phrase with the card's id, and `onReport` of Report this problem. */
export function createIntegrationCards (group: HTMLElement, list: HTMLElement, onOpen: () => void, onAction: (id: string, action: 'review' | 'remove' | 'import-phrase') => void, onReport: (id: string) => void): IntegrationCards {
  const drawn = new Map<string, Drawn>()

  function build (card: IntegrationCard): Drawn {
    const root = element('section', 'card integration-card')
    root.setAttribute('role', 'listitem')
    root.dataset['id'] = card.id
    const mark = element('img', 'card-mark')
    mark.alt = ''
    mark.hidden = true
    mark.addEventListener('error', () => { mark.hidden = true })
    const name = element('h3', 'card-name')
    const type = element('span', 'card-type')
    const head = element('div', 'card-head')
    head.append(mark, name, type)
    const state = element('p', 'card-state')
    const report = element('button', 'card-report', 'Report this problem')
    report.type = 'button'
    report.hidden = true
    report.addEventListener('click', () => { onReport(card.id) })
    const open = element('button', 'open-integrations', 'Open in Integrations')
    open.type = 'button'
    open.addEventListener('click', onOpen)
    const importPhrase = element('button', 'import-phrase', 'Import a recovery phrase')
    importPhrase.type = 'button'
    importPhrase.hidden = true
    importPhrase.addEventListener('click', () => { onAction(card.id, 'import-phrase') })
    const review = element('button', 'review-integration', 'Review')
    review.type = 'button'
    review.addEventListener('click', () => { onAction(card.id, 'review') })
    const remove = element('button', 'remove-integration', 'Remove')
    remove.type = 'button'
    remove.addEventListener('click', () => { onAction(card.id, 'remove') })
    const stopActions = element('div', 'stop-actions')
    stopActions.append(review, remove)
    stopActions.hidden = true
    root.append(head, state, report, open, importPhrase, stopActions)
    return { root, mark, name, type, state, report, open, importPhrase, stopActions }
  }

  return {
    update: (cards) => {
      const shown = new Set(cards.map((card) => card.id))
      for (const [id, entry] of drawn) {
        if (shown.has(id)) continue
        entry.root.remove()
        drawn.delete(id)
      }
      for (const card of cards) {
        let entry = drawn.get(card.id)
        if (entry === undefined) {
          entry = build(card)
          drawn.set(card.id, entry)
        }
        const src = serviceMark(card.icon)
        if (src === undefined) {
          entry.mark.removeAttribute('src')
          entry.mark.hidden = true
        } else if (entry.mark.getAttribute('src') !== src) {
          entry.mark.src = src
          entry.mark.hidden = false
        }
        entry.name.textContent = card.name
        entry.type.textContent = card.typeWords
        entry.state.textContent = card.state
        entry.state.dataset['tone'] = card.tone
        entry.report.hidden = card.canReport !== true
        entry.open.hidden = card.needsOk === true
        entry.importPhrase.hidden = card.importPhrase !== true
        entry.stopActions.hidden = card.needsOk !== true
      }
      // Appending a node that is already a child moves it, so this puts the cards in the order main sent without drawing any again.
      list.append(...cards.flatMap((card) => drawn.get(card.id)?.root ?? []))
      group.hidden = cards.length === 0
    }
  }
}
