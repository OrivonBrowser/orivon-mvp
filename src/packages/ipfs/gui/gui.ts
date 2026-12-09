// The package's own page, joined to its document: it asks the node's page for the settings it holds, shows them, and carries each change to it over the channel of the origin; and it sets the pinning
// service up through `orivonIntegration.use('PINNING_0_1')`, which the browser gives this page because the node's declaration (the one that draws it) uses the code. The node's page keeps the values and says
// whether it took a change; the token typed for the pinning service is read from its box into the call of `connect`, the box is emptied at once, and it is kept nowhere else.
import type { NodeSetting } from '../../../main/announce/node-settings-hook.js'
import { SETTINGS_CHANNEL } from '../node-settings-channel.js'
import type { NodeValues } from '../node-values.js'
import { createSettingsClient } from './client.js'
import { GUI_IDS, PINNING_IDS } from './ids.js'
import { createPinningClient } from './pinning-client.js'
import type { PinningHandle } from './pinning-client.js'
import { PINNING_ASKING, PINNING_EXAMPLES, PINNING_GATEWAY_PLACEHOLDER, PINNING_KEPT_SEALED, PINNING_KEPT_UNTIL_QUIT, PINNING_TOKEN_PLACEHOLDER, PINNING_URL_PLACEHOLDER, NODE_SILENT, NOT_TAKEN, RELAY_PROBLEM, RELAY_PLACEHOLDER, connectedTo, gatewayOf } from './words.js'

/** How long the page waits for the node's page to answer: the node answers from memory, so a longer wait means it is not running. */
const WAIT_MS = 2_500

const found = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const client = createSettingsClient({
  channel: new BroadcastChannel(SETTINGS_CHANNEL),
  waitMs: WAIT_MS,
  after: (run, ms) => { setTimeout(run, ms) },
  newId: () => crypto.randomUUID()
})

const lookup = found<HTMLInputElement>(GUI_IDS.lookup)
const announce = found<HTMLInputElement>(GUI_IDS.announce)
const relay = found<HTMLInputElement>(GUI_IDS.relay)
const relayProblem = found(GUI_IDS.relayProblem)
const status = found(GUI_IDS.status)

relay.placeholder = RELAY_PLACEHOLDER

function show (view: NodeValues): void {
  lookup.checked = view.lookupService
  announce.checked = view.keepAnnounced
  // A box the person is typing in is theirs until they leave it.
  if (document.activeElement !== relay) relay.value = view.publishRelay
  for (const control of [lookup, announce, relay]) control.disabled = false
  status.textContent = ''
}

async function change (setting: NodeSetting, value: unknown): Promise<void> {
  const outcome = await client.set(setting, value)
  if (outcome.ok) {
    show(outcome.view)
    relayProblem.textContent = ''
    relay.setAttribute('aria-invalid', 'false')
    return
  }
  if (setting === 'relay') {
    relayProblem.textContent = outcome.reason === undefined ? NODE_SILENT : RELAY_PROBLEM
    relay.setAttribute('aria-invalid', 'true')
    return
  }
  status.textContent = outcome.reason === undefined ? NODE_SILENT : NOT_TAKEN
  // A switch the node did not take goes back to what it holds.
  const view = await client.view()
  if (view !== undefined) show(view)
}

lookup.addEventListener('change', () => { void change('lookupService', lookup.checked) })
announce.addEventListener('change', () => { void change('announce', announce.checked) })
// Saved when the person is done (Enter or leaving the box), not on every key: a half-typed address is not a value.
relay.addEventListener('change', () => { void change('relay', relay.value.trim()) })
client.onChanged(show)

void client.view().then((view) => {
  if (view === undefined) status.textContent = NODE_SILENT
  else show(view)
})

// The pinning service. The browser's own words for a refusal name the field; a failure of the service is shown beside the form.
const pinning = createPinningClient((window as unknown as { readonly orivonIntegration?: { readonly use: (code: string) => Promise<PinningHandle | null> } }).orivonIntegration ?? { use: async () => null })
const pinningForm = found(PINNING_IDS.form)
const pinningConnected = found(PINNING_IDS.connected)
const pinningUrl = found<HTMLInputElement>(PINNING_IDS.url)
const pinningGateway = found<HTMLInputElement>(PINNING_IDS.gateway)
const pinningToken = found<HTMLInputElement>(PINNING_IDS.token)
const pinningConnect = found<HTMLButtonElement>(PINNING_IDS.connect)
const pinningForget = found<HTMLButtonElement>(PINNING_IDS.forget)
const pinningProgress = found(PINNING_IDS.progress)
pinningUrl.placeholder = PINNING_URL_PLACEHOLDER
pinningGateway.placeholder = PINNING_GATEWAY_PLACEHOLDER
pinningToken.placeholder = PINNING_TOKEN_PLACEHOLDER
found(PINNING_IDS.examples).textContent = PINNING_EXAMPLES
const pinningProblems: Record<string, HTMLElement> = { address: found(PINNING_IDS.urlProblem), gateway: found(PINNING_IDS.gatewayProblem), token: found(PINNING_IDS.tokenProblem), service: found(PINNING_IDS.problem) }

function clearPinningProblems (): void {
  for (const each of Object.values(pinningProblems)) each.textContent = ''
  found(PINNING_IDS.status).textContent = ''
}

function showPinning (view: { readonly set: boolean, readonly host?: string, readonly gatewayHost?: string, readonly persistent: boolean }): void {
  const connected = view.set && view.host !== undefined
  pinningForm.hidden = connected
  pinningConnected.hidden = !connected
  if (connected) {
    found(PINNING_IDS.host).textContent = connectedTo(view.host ?? '')
    found(PINNING_IDS.gatewayLine).textContent = view.gatewayHost === undefined ? '' : gatewayOf(view.gatewayHost)
    found(PINNING_IDS.persistence).textContent = view.persistent ? PINNING_KEPT_SEALED : PINNING_KEPT_UNTIL_QUIT
  }
  for (const control of [pinningUrl, pinningGateway, pinningToken, pinningConnect]) control.disabled = false
}

function pinningBusy (busy: boolean): void {
  for (const control of [pinningUrl, pinningGateway, pinningToken, pinningConnect, pinningForget]) control.disabled = busy
  pinningConnect.textContent = busy ? pinningConnect.dataset.busy ?? '' : pinningConnect.dataset.ready ?? ''
  pinningProgress.textContent = busy ? PINNING_ASKING : ''
}

async function connectPinning (): Promise<void> {
  // The token leaves its box before anything is awaited: what is shown or kept afterwards never holds it.
  const sent = pinningToken.value
  pinningToken.value = ''
  clearPinningProblems()
  pinningBusy(true)
  const outcome = await pinning.connect(pinningUrl.value, pinningGateway.value, sent)
  pinningBusy(false)
  if (outcome.ok) {
    pinningUrl.value = ''
    pinningGateway.value = ''
    showPinning(outcome.view)
    return
  }
  (pinningProblems[outcome.field] ?? pinningProblems.service)!.textContent = outcome.reason
}

async function forgetPinning (): Promise<void> {
  clearPinningProblems()
  const outcome = await pinning.forget()
  if (outcome.ok) showPinning(outcome.view)
  else found(PINNING_IDS.status).textContent = outcome.reason
}

pinningConnect.addEventListener('click', () => { void connectPinning() })
for (const control of [pinningUrl, pinningGateway, pinningToken]) control.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !pinningConnect.disabled) void connectPinning() })
pinningForget.addEventListener('click', () => { void forgetPinning() })

void pinning.view().then((read) => {
  if ('problem' in read) found(PINNING_IDS.status).textContent = read.problem
  else showPinning(read.view)
})
