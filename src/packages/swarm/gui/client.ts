// The package's own page asking the node's page about what it shows and does over the channel of the origin (`../gui-channel.ts`): an ask gets the answer with its id, or nothing when the node's page is not
// running, and a change any page made, or the node's own, arrives as an answer with no id. The node's page is the keeper; this only asks and shows. No DOM, so a test gives it a fake channel.
import { GUI_CHANGED, answerOf } from '../gui-channel.js'
import type { GuiAnswer, GuiAsk, GuiView, Said } from '../gui-channel.js'
import type { NodeKind } from '../publisher/ports.js'

/** What the client needs of a channel: a message out, a message in. */
export interface AskChannel {
  readonly postMessage: (message: GuiAsk) => void
  readonly addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void
}

/** How long an ask waits for an answer before it is taken as none, by what it asks. */
export interface Waits {
  /** The node's page answers a look from memory, so a longer wait means it is not running. */
  readonly look: number
  /** Reading the batches may start the node, and is held to its own limit by the node's page. */
  readonly read: number
  /** A check asks a node that may be slow; the page keeps it on its own limit. */
  readonly act: number
}

export interface ClientDeps {
  readonly channel: AskChannel
  readonly waits: Waits
  readonly after: (run: () => void, ms: number) => void
  /** A new id for an ask; no two asks of one page share one. */
  readonly newId: () => string
}

/** The answer to an ask: the view now (and what an action said), or why the node's page would not (`undefined` when it never answered). */
export type Outcome = { readonly ok: true, readonly view: GuiView, readonly said?: Said } | { readonly ok: false, readonly reason: string | undefined }

export interface GuiClient {
  readonly view: () => Promise<Outcome>
  readonly read: () => Promise<Outcome>
  /** The token is only an argument of this one ask: the client keeps nothing of it. */
  readonly check: (url: string, token: string) => Promise<Outcome>
  readonly choose: (node: NodeKind) => Promise<Outcome>
  readonly forget: () => Promise<Outcome>
  /** Calls `listener` with the view after a change any page made or the node's page saw. */
  readonly onChanged: (listener: (view: GuiView) => void) => void
}

export function createGuiClient ({ channel, waits, after, newId }: ClientDeps): GuiClient {
  const waiting = new Map<string, (answer: GuiAnswer | undefined) => void>()
  const listeners: Array<(view: GuiView) => void> = []
  channel.addEventListener('message', (event) => {
    const answer = answerOf(event.data)
    if (answer === undefined) return
    if (answer.id === GUI_CHANGED) {
      if (answer.ok) for (const listener of listeners) listener(answer.view)
      return
    }
    const resolve = waiting.get(answer.id)
    if (resolve === undefined) return
    waiting.delete(answer.id)
    resolve(answer)
  })
  const ask = async (make: (id: string) => GuiAsk, waitMs: number): Promise<Outcome> => {
    const id = newId()
    const answered = new Promise<GuiAnswer | undefined>((resolve) => {
      waiting.set(id, resolve)
      after(() => {
        if (waiting.delete(id)) resolve(undefined)
      }, waitMs)
    })
    channel.postMessage(make(id))
    const answer = await answered
    if (answer === undefined) return { ok: false, reason: undefined }
    return answer.ok ? { ok: true, view: answer.view, ...(answer.said === undefined ? {} : { said: answer.said }) } : { ok: false, reason: answer.reason }
  }
  return {
    view: async () => await ask((id) => ({ id, type: 'view' }), waits.look),
    read: async () => await ask((id) => ({ id, type: 'read' }), waits.read),
    check: async (url, token) => await ask((id) => ({ id, type: 'check', url, token }), waits.act),
    choose: async (node) => await ask((id) => ({ id, type: 'choose', node }), waits.act),
    forget: async () => await ask((id) => ({ id, type: 'forget' }), waits.act),
    onChanged: (listener) => { listeners.push(listener) }
  }
}
