// How the IPFS package page draws the pinning service: the form that names one (its address, the address of its gateway if it has one, and the token) and, once one is
// connected, the host it is, how long the connection lasts and the button that forgets it. The token is typed into a field that shows dots and is
// emptied as soon as it is sent; nothing drawn here holds it afterwards.
import { h } from '../../../renderer/pages/shared/dom.js'
import type { PinningPart, PinningProblem } from './pinning-part.js'
import type { SettingsState } from '../../../renderer/pages/settings/state.js'

/** The words a refusal is shown with, next to the field it is about. */
const problemFor = (problem: PinningProblem | undefined, field: PinningProblem['field']): string | undefined => problem?.field === field ? problem.reason : undefined

function field (label: string, id: string, control: HTMLInputElement, problem: string | undefined): HTMLElement {
  return h('label', { className: 'field' },
    h('span', null, label),
    control,
    problem === undefined ? null : h('span', { className: 'problem', role: 'alert', id: `${id}-problem`, textContent: problem }))
}

function input (id: string, label: string, placeholder: string, value = '', secret = false): HTMLInputElement {
  return h('input', { className: 'text', id, type: secret ? 'password' : 'text', placeholder, ariaLabel: label, autocomplete: 'off', spellcheck: false, maxLength: secret ? 4096 : 512, value })
}

function connectedView (part: PinningPart, host: string, gatewayHost: string | undefined, persistent: boolean): HTMLElement {
  return h('div', { className: 'pinning-connected' },
    h('p', { className: 'pinning-host', id: 'pinning-host', textContent: `Connected to ${host}` }),
    gatewayHost === undefined ? null : h('p', { className: 'muted', id: 'pinning-gateway', textContent: `Its gateway, used to check a folder is served: ${gatewayHost}` }),
    h('p', { className: 'muted', id: 'pinning-persistence', textContent: persistent ? "The token is kept in this computer's system keyring." : 'The token is kept until Orivon is closed, since this computer has no system keyring to keep it in.' }),
    h('p', { className: 'muted', textContent: 'Forgetting the service does not remove what it holds. Delete a site first if you want its copy released.' }),
    part.problem === undefined ? null : h('p', { className: 'problem', role: 'alert', id: 'pinning-problem', textContent: part.problem.reason }),
    h('button', { className: 'btn small', type: 'button', id: 'pinning-forget', textContent: 'Forget this service', disabled: part.busy, onclick: () => { void part.forget() } }))
}

function connectForm (part: PinningPart): HTMLElement {
  const url = input('pinning-url', 'Service address', 'https://api.example.com/psa', part.draft.url)
  const gateway = input('pinning-gateway-url', 'Gateway address', 'https://gateway.example.com', part.draft.gateway)
  const token = input('pinning-token', 'Access token', 'The token you made at the service', '', true)
  const connect = h('button', { className: 'btn primary', type: 'button', id: 'pinning-connect', textContent: part.busy ? 'Checking…' : 'Connect', disabled: part.busy })
  const submit = (): void => {
    const sent = token.value
    token.value = ''
    void part.connect(url.value, gateway.value, sent)
  }
  connect.addEventListener('click', submit)
  for (const control of [url, gateway, token]) control.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !part.busy) submit() })
  const other = part.problem !== undefined && !['address', 'gateway', 'token'].includes(part.problem.field) ? part.problem.reason : undefined
  return h('div', { className: 'pinning-form' },
    field('Service address', 'pinning-url', url, problemFor(part.problem, 'address')),
    field('Gateway address, if the service has one', 'pinning-gateway-url', gateway, problemFor(part.problem, 'gateway')),
    field('Access token', 'pinning-token', token, problemFor(part.problem, 'token')),
    other === undefined ? null : h('p', { className: 'problem', role: 'alert', id: 'pinning-problem', textContent: other }),
    h('div', { className: 'pinning-actions' }, connect, part.busy ? h('span', { className: 'muted', role: 'status', textContent: 'Asking the service whether it takes the token…' }) : null))
}

export function renderPinning (state: SettingsState): HTMLElement {
  const part = state.part<PinningPart>('pinning')
  const view = part.view
  if (view === null) return h('span', { className: 'muted', textContent: 'Checking…' })
  if (view.set && view.host !== undefined) return connectedView(part, view.host, view.gatewayHost, view.persistent)
  return connectForm(part)
}
