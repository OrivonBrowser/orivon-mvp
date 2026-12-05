// How the IPFS package page draws the node's settings: the two switches and the relay's text box. The same elements Settings draws for its own switches and text, over the
// package's part instead of the browser's settings.
import { h } from '../../../renderer/pages/shared/dom.js'
import type { SettingsState } from '../../../renderer/pages/settings/state.js'
import type { NodeSettingsPart } from './node-settings-part.js'

const RELAY_PLACEHOLDER = '/dns4/relay.example.org/tcp/443/p2p/12D3Koo...'
const RELAY_PROBLEM = 'Write it as /dns4/<name>/tcp/<port>/p2p/<relay id>, with ip4 or ip6 and an address in place of dns4 and the name if you prefer. It must be a public address.'

function switchOf (id: string, checked: boolean, onChange: (checked: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', id, checked })
  input.addEventListener('change', () => {
    // A click leaves the switch focused, and a focused input that is not settled holds every redraw.
    input.dataset['settled'] = 'true'
    onChange(input.checked)
  })
  return h('span', { className: 'switch' }, input, h('span', { className: 'track' }))
}

const loading = (): HTMLElement => h('span', { className: 'muted', textContent: 'Checking…' })

export function renderLookup (state: SettingsState): HTMLElement {
  const part = state.part<NodeSettingsPart>('nodeSettings')
  return part.view === null ? loading() : switchOf('node-lookup-switch', part.view.lookupService, (checked) => { void part.set('lookupService', checked) })
}

export function renderKeepAnnounced (state: SettingsState): HTMLElement {
  const part = state.part<NodeSettingsPart>('nodeSettings')
  return part.view === null ? loading() : switchOf('node-keep-announced-switch', part.view.keepAnnounced, (checked) => { void part.set('announce', checked) })
}

export function renderRelay (state: SettingsState): HTMLElement {
  const part = state.part<NodeSettingsPart>('nodeSettings')
  if (part.view === null) return loading()
  const input = h('input', { className: 'text', type: 'text', id: 'node-relay-text', placeholder: RELAY_PLACEHOLDER, maxLength: 512, value: part.view.publishRelay })
  const problem = h('p', { className: 'problem', role: 'alert', textContent: part.problem?.setting === 'relay' ? RELAY_PROBLEM : '' })
  input.setAttribute('aria-invalid', part.problem?.setting === 'relay' ? 'true' : 'false')
  // Saved when the person is done (Enter or leaving the box), not on every key: a half-typed address is not a value.
  input.addEventListener('change', () => { void part.set('relay', input.value.trim()) })
  return h('div', { className: 'text-control' }, input, problem)
}
