// Explore EthFS: files already on Ethereum that are worth looking at, from a list made once from mainnet's creation events. Each
// card opens the file by its pointer, which names the file itself; the list is data (catalog.js) and nothing here reaches the chain.

import { EXAMPLES, GROUPS } from '../catalog.js'
import { el, fill } from '../dom.js'
import { bytesLabel } from '../format.js'
import { buildHash, fileHash } from '../router.js'
import { addressOf } from '../target.js'
import { copyButton } from './copy-button.js'

/**
 * @param {string} text @param {import('../catalog.js').Example} example
 */
function matches (text, example) {
  const wanted = text.trim().toLowerCase()
  if (wanted === '') return true
  return [example.title, example.filename, example.why, example.license, example.pointer].some((field) => field.toLowerCase().includes(wanted))
}

/**
 * @param {HTMLElement} root
 * @param {import('../router.js').Route} route
 * @param {{ navigate: (hash: string) => void }} app
 */
export function exploreView (root, route, app) {
  const results = el('div', { class: 'results' })
  const input = /** @type {HTMLInputElement} */ (el('input', { class: 'search', type: 'search', placeholder: 'Search the examples', autocomplete: 'off', spellcheck: 'false', value: route.q, 'aria-label': 'Search the examples' }))

  function draw () {
    const shown = EXAMPLES.filter((example) => (route.group === null || example.group === route.group) && matches(input.value, example))
    fill(results, shown.length === 0 && el('p', { class: 'empty', text: 'No example matches. Open a file by its pointer or name on the Open page.' }),
      GROUPS.map((group) => {
        const cards = shown.filter((example) => example.group === group.id)
        if (cards.length === 0) return null
        return el('section', { class: 'group' },
          el('h2', { text: group.name }),
          el('p', { class: 'muted', text: group.note }),
          el('ul', { class: 'cards' }, cards.map(card)))
      }))
  }

  /** @param {import('../catalog.js').Example} example */
  function card (example) {
    return el('li', { class: 'card', 'data-example': example.id },
      el('h3', {}, el('a', { href: fileHash(example.pointer), text: example.title })),
      el('p', { class: 'mono muted', text: example.filename }),
      el('p', { text: example.why }),
      el('p', { class: 'facts muted', text: [bytesLabel(example.bytes), example.license === '' ? 'no licence stated' : example.license.split('\n')[0]?.slice(0, 80) ?? ''].join(' | ') }),
      el('div', { class: 'actions' },
        el('a', { class: 'btn primary', href: fileHash(example.pointer), text: 'Open' }),
        copyButton(addressOf(example.pointer), 'Copy address')))
  }

  input.addEventListener('input', () => {
    route = { ...route, q: input.value }
    history.replaceState(null, '', buildHash(route))
    draw()
  })
  const chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'Show' },
    chip('All', null), GROUPS.map((group) => chip(group.name, group.id)))

  /** @param {string} label @param {string | null} id */
  function chip (label, id) {
    return el('a', { class: 'chip', href: buildHash({ ...route, group: id }), 'aria-current': route.group === id ? 'true' : null, text: label })
  }

  fill(root,
    el('header', { class: 'page-head' },
      el('h1', { text: 'Explore EthFS' }),
      el('p', { class: 'lede', text: 'Files that people already keep on Ethereum, each opened by its pointer and checked against it. A pointer names the file itself, so what opens is exactly what was written.' })),
    el('div', { class: 'tools' }, input, chips),
    results)
  draw()
  void app
}
