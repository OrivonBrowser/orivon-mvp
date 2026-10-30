// Draws the installed integrations that do not work, under the node cards: a name, what it is, why it does not work, and a button
// into the Integrations page. Cards are updated in place on every push and dropped when the integration works again; the whole
// group is hidden while none shows. Every text goes in through textContent, never markup.

import type { IntegrationCard } from '../../main/networks/networks-view.js'

interface Drawn {
  readonly root: HTMLElement
  readonly name: HTMLElement
  readonly type: HTMLElement
  readonly state: HTMLElement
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

/** `group` is the whole section, shown only while a card is; `list` holds the cards. */
export function createIntegrationCards (group: HTMLElement, list: HTMLElement, onOpen: () => void): IntegrationCards {
  const drawn = new Map<string, Drawn>()

  function build (card: IntegrationCard): Drawn {
    const root = element('section', 'card integration-card')
    root.setAttribute('role', 'listitem')
    root.dataset['id'] = card.id
    const name = element('h3', 'card-name')
    const type = element('span', 'card-type')
    const head = element('div', 'card-head')
    head.append(name, type)
    const state = element('p', 'card-state')
    const open = element('button', 'open-integrations', 'Open in Integrations')
    open.type = 'button'
    open.addEventListener('click', onOpen)
    root.append(head, state, open)
    return { root, name, type, state }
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
        entry.name.textContent = card.name
        entry.type.textContent = card.typeWords
        entry.state.textContent = card.state
        entry.state.dataset['tone'] = card.tone
      }
      // Appending a node that is already a child moves it, so this puts the cards in the order main sent without drawing any again.
      list.append(...cards.flatMap((card) => drawn.get(card.id)?.root ?? []))
      group.hidden = cards.length === 0
    }
  }
}
