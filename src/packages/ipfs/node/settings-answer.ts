// The node's page answering the package's own page about the node's settings, on the channel of the origin (`../node-settings-channel.ts`): it tells the values on a `view`, keeps a
// value on a `set` and says whether it did, and tells every page the new values when one changed. The page is the keeper (`settings.ts`); what it answers is only what it holds.
import { SETTINGS_CHANGED, askOf } from '../node-settings-channel.js'
import type { SettingsAnswer } from '../node-settings-channel.js'
import type { NodeSettingsStore } from './settings.js'

/** What the answering needs of a channel: a message in, a message out. */
export interface SettingsChannel {
  readonly postMessage: (message: SettingsAnswer) => void
  readonly addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void
}

const NOT_ACCEPTED = 'not-accepted'
const NOT_KEPT = 'not-kept'

/** Starts answering `channel` from `store`; `changed` is told after each answer that changed a value, so whatever reads the values besides the pages looks again at once. */
export function answerSettings (channel: SettingsChannel, store: NodeSettingsStore, changed?: () => void): void {
  channel.addEventListener('message', (event) => {
    const ask = askOf(event.data)
    if (ask === undefined) return
    if (ask.type === 'view') {
      channel.postMessage({ id: ask.id, ok: true, view: store.view() })
      return
    }
    const before = store.view()
    if (!store.set(ask.setting, ask.value)) {
      channel.postMessage({ id: ask.id, ok: false, reason: ask.value === undefined || typeof ask.value === 'object' || ask.value === null ? NOT_ACCEPTED : NOT_KEPT })
      return
    }
    const view = store.view()
    channel.postMessage({ id: ask.id, ok: true, view })
    if (JSON.stringify(view) === JSON.stringify(before)) return
    channel.postMessage({ id: SETTINGS_CHANGED, ok: true, view })
    changed?.()
  })
}
