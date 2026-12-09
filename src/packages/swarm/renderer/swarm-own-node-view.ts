// How the Swarm package page draws the node the person named for publishing to Swarm: the address and the token, the button that asks the node and keeps it, which
// node publishes, and the words main wrote for each state. Everything shown is words main already wrote; the token is a password box that is empty
// when drawn, since no reply holds it.
import { h } from '../../../renderer/pages/shared/dom.js'
import type { SettingsState } from '../../../renderer/pages/settings/state.js'
import type { SwarmOwnNodePart } from './swarm-own-node-part.js'

const TOKEN_KEPT = 'A token is kept for this node and is not shown again. Leave the box empty to keep it.'
const TOKEN_THIS_RUN = ' It lasts until Orivon closes, because this computer has no keyring to seal it with.'
const PLACEHOLDER = 'http://127.0.0.1:1633'

function field (id: string, label: string, input: HTMLInputElement, hint: string): HTMLElement {
  return h('div', { className: 'own-node-field' },
    h('label', { htmlFor: id, textContent: label }),
    input,
    h('span', { className: 'muted', textContent: hint }))
}

function chooser (part: SwarmOwnNodePart): HTMLElement {
  const view = part.view
  const named = view?.named === true
  const choice = (node: 'builtin' | 'own', id: string, text: string): HTMLButtonElement => {
    const chosen = (view?.chosen ?? 'builtin') === node
    const button = h('button', { className: chosen ? 'btn primary' : 'btn', type: 'button', id, textContent: text, disabled: part.busy || (node === 'own' && !named), onclick: () => { void part.choose(node) } })
    button.setAttribute('aria-pressed', String(chosen))
    return button
  }
  return h('div', { className: 'own-node-choice', role: 'group', ariaLabel: 'Which node publishes' },
    choice('builtin', 'own-node-use-builtin', 'Orivon\'s own node'),
    choice('own', 'own-node-use-own', 'Your node'))
}

export function renderOwnNode (state: SettingsState): HTMLElement {
  const part = state.part<SwarmOwnNodePart>('swarmOwnNode')
  const view = part.view
  if (view === null) return h('span', { className: 'muted', textContent: 'Checking…' })
  const address = h('input', { className: 'text', type: 'text', id: 'own-node-address', value: part.addressShown(), placeholder: PLACEHOLDER, maxLength: 512, autocomplete: 'off', spellcheck: false })
  const token = h('input', { className: 'text', type: 'password', id: 'own-node-token', maxLength: 1024, autocomplete: 'off', spellcheck: false })
  // A token typed for one address is gone when another is typed, and the box says so by emptying.
  address.addEventListener('input', () => {
    part.typedAddress(address.value)
    if (!part.holdsToken()) token.value = ''
  })
  token.setAttribute('aria-label', 'Token of the node, only if it is in restricted mode')
  token.addEventListener('input', () => { part.typedToken(token.value) })
  for (const box of [address, token]) box.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !part.busy) void part.check() })
  const tokenHint = view.tokenKept ? `${TOKEN_KEPT}${view.tokenLasts ? '' : TOKEN_THIS_RUN}` : 'Only for a node in restricted mode. It is sealed on this computer and sent to the node alone.'
  return h('div', { className: 'own-node' },
    h('p', { className: 'own-node-state', id: 'own-node-state', role: 'status', textContent: view.words }),
    field('own-node-address', 'Address of your node', address, 'For a node on this computer or your home network, type the address as numbers, like http://192.168.1.20:1633. Any other address starts with https://.'),
    field('own-node-token', 'Token', token, tokenHint),
    h('div', { className: 'own-node-actions' },
      h('button', { className: 'btn primary', type: 'button', id: 'own-node-check', textContent: part.busy ? 'Asking…' : 'Check and keep', disabled: part.busy, onclick: () => { void part.check() } }),
      view.named ? h('button', { className: 'btn', type: 'button', id: 'own-node-forget', textContent: 'Forget this node', disabled: part.busy, onclick: () => { void part.forget() } }) : null),
    part.message === undefined ? null : h('p', { className: part.message.ok ? 'muted own-node-message' : 'problem own-node-message', id: 'own-node-message', role: part.message.ok ? 'status' : 'alert', textContent: part.message.words }),
    h('p', { className: 'own-node-lead', textContent: 'Publish through' }),
    chooser(part))
}
