// The package's own page, joined to its document: it asks the hidden page for the state, shows it and sends the person's choices. It holds no privilege and no state.
import { CHANNEL } from '../integration/channel.js'
import type { PageMessage, PageState } from '../integration/channel.js'
import { effortChoices, modelChoices, statusWords } from './view.js'
import type { Choice } from './view.js'

const found = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const channel = new BroadcastChannel(CHANNEL)
const ask = (message: Record<string, unknown>): void => { channel.postMessage({ id: crypto.randomUUID(), ...message }) }

function fill (select: HTMLSelectElement, choices: readonly Choice[], value: string): void {
  select.replaceChildren(...choices.map((choice) => new Option(choice.label, choice.value)))
  select.value = choices.some((choice) => choice.value === value) ? value : ''
}

function show (state: PageState): void {
  found('status').textContent = statusWords(state, Date.now())
  fill(found<HTMLSelectElement>('model'), modelChoices(state), state.model ?? '')
  fill(found<HTMLSelectElement>('effort'), effortChoices(state), state.effort ?? '')
  found<HTMLInputElement>('paid').checked = state.paid
}

channel.addEventListener('message', (event) => {
  const message = event.data as PageMessage | undefined
  if (message !== undefined && typeof message.id === 'string' && typeof message.state === 'object') show(message.state)
})
found('check').addEventListener('click', () => { found('status').textContent = 'Checking'; ask({ type: 'check' }) })
found<HTMLSelectElement>('model').addEventListener('change', (event) => { ask({ type: 'choose', model: (event.target as HTMLSelectElement).value || null, effort: null }) })
found<HTMLSelectElement>('effort').addEventListener('change', (event) => { ask({ type: 'choose', effort: (event.target as HTMLSelectElement).value || null }) })
found<HTMLInputElement>('paid').addEventListener('change', (event) => { ask({ type: 'paid', on: (event.target as HTMLInputElement).checked }) })
ask({ type: 'state' })
