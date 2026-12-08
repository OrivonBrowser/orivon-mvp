// The package's own page asking the node's page about the node's settings over the channel of the origin (`../node-settings-channel.ts`): an ask gets the answer with its id, or nothing when the
// node's page is not running, and a change another page made arrives as an answer with no id. The node's page is the keeper of the values; this only asks and shows. No DOM, so a test gives it a fake channel.
import { SETTINGS_CHANGED, answerOf } from '../node-settings-channel.js'
import type { SettingsAnswer, SettingsAsk } from '../node-settings-channel.js'
import type { NodeValues } from '../node-values.js'
import type { NodeSetting } from '../../../main/announce/node-settings-hook.js'

/** What the client needs of a channel: a message out, a message in. */
export interface AskChannel {
  readonly postMessage: (message: SettingsAsk) => void
  readonly addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void
}

export interface ClientDeps {
  readonly channel: AskChannel
  /** How long an ask waits for an answer before it is taken as none. */
  readonly waitMs: number
  readonly after: (run: () => void, ms: number) => void
  /** A new id for an ask; no two asks of one page share one. */
  readonly newId: () => string
}

/** The answer to a change: the values now, or the reason the node would not keep it (`undefined` when it never answered). */
export type SetOutcome = { readonly ok: true, readonly view: NodeValues } | { readonly ok: false, readonly reason: string | undefined }

export interface SettingsClient {
  /** The values the node holds, or undefined when it did not answer in time. */
  readonly view: () => Promise<NodeValues | undefined>
  readonly set: (setting: NodeSetting, value: unknown) => Promise<SetOutcome>
  /** Calls `listener` with the values after a change any page made. */
  readonly onChanged: (listener: (view: NodeValues) => void) => void
}

export function createSettingsClient ({ channel, waitMs, after, newId }: ClientDeps): SettingsClient {
  const waiting = new Map<string, (answer: SettingsAnswer | undefined) => void>()
  const listeners: Array<(view: NodeValues) => void> = []
  channel.addEventListener('message', (event) => {
    const answer = answerOf(event.data)
    if (answer === undefined) return
    if (answer.id === SETTINGS_CHANGED) {
      if (answer.ok) for (const listener of listeners) listener(answer.view)
      return
    }
    const resolve = waiting.get(answer.id)
    if (resolve === undefined) return
    waiting.delete(answer.id)
    resolve(answer)
  })
  const ask = async (make: (id: string) => SettingsAsk): Promise<SettingsAnswer | undefined> => {
    const id = newId()
    const answered = new Promise<SettingsAnswer | undefined>((resolve) => {
      waiting.set(id, resolve)
      after(() => {
        if (waiting.delete(id)) resolve(undefined)
      }, waitMs)
    })
    channel.postMessage(make(id))
    return await answered
  }
  return {
    view: async () => {
      const answer = await ask((id) => ({ id, type: 'view' }))
      return answer?.ok === true ? answer.view : undefined
    },
    set: async (setting, value) => {
      const answer = await ask((id) => ({ id, type: 'set', setting, value }))
      if (answer === undefined) return { ok: false, reason: undefined }
      return answer.ok ? { ok: true, view: answer.view } : { ok: false, reason: answer.reason }
    },
    onChanged: (listener) => { listeners.push(listener) }
  }
}
