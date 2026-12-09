// The package's own page, joined to its document: it asks the node's page for the settings it holds, shows them, and carries each change to it over the channel of the origin. The page has no preload and
// reaches nothing but that channel and its own document; the node's page keeps the values and says whether it took a change.
import type { NodeSetting } from '../../../main/announce/node-settings-hook.js'
import { SETTINGS_CHANNEL } from '../node-settings-channel.js'
import type { NodeValues } from '../node-values.js'
import { createSettingsClient } from './client.js'
import { GUI_IDS } from './ids.js'
import { NODE_SILENT, NOT_TAKEN, RELAY_PROBLEM, RELAY_PLACEHOLDER } from './words.js'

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
