// The page asking its host over the channel of the origin (`../gui-wire.ts`): an ask gets the answer with its id, and a change arrives as a pushed message. No DOM, so a test gives it a fake channel.
import { MODELS_CHANNEL, PUSHED } from '../gui-wire.js'
import type { ModelsAnswer, ModelsAsk, ModelsState } from '../gui-wire.js'

export { MODELS_CHANNEL }

/** What the client needs of a channel: a message out, a message in. */
export interface AskChannel {
  readonly postMessage: (message: ModelsAsk) => void
  readonly addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void
}

export interface ClientDeps {
  readonly channel: AskChannel
  /** How long the page waits for the state before it says nothing answered: the host answers it from memory. */
  readonly waitMs: number
  readonly after: (run: () => void, ms: number) => void
  /** A new id for an ask; no two asks of one page share one. */
  readonly newId: () => string
}

/** An ask without its id, which the client gives. */
type WithoutId<One> = One extends unknown ? Omit<One, 'id'> : never
export type Ask = WithoutId<ModelsAsk>

export interface ModelsClient {
  /** The state as it is now, or undefined when the host did not answer in time. A state that comes later still reaches `onState`. */
  readonly state: () => Promise<ModelsState | undefined>
  /** A change the host is asked to make. It waits as long as the host takes: adding a connection asks the service first. */
  readonly send: (ask: Ask) => Promise<ModelsAnswer>
  /** Calls `listener` with every state the host sends, pushed or in an answer. */
  readonly onState: (listener: (state: ModelsState) => void) => void
}

const answerOf = (data: unknown): ModelsAnswer | undefined => {
  if (typeof data !== 'object' || data === null) return undefined
  const answer = data as Partial<Record<string, unknown>>
  if (typeof answer['id'] !== 'string' || typeof answer['ok'] !== 'boolean') return undefined
  const state = answer['state'] as Partial<ModelsState> | undefined
  if (answer['ok'] && !(Array.isArray(state?.rows) && Array.isArray(state.kinds))) return undefined
  return data as ModelsAnswer
}

export function createModelsClient ({ channel, waitMs, after, newId }: ClientDeps): ModelsClient {
  const waiting = new Map<string, (answer: ModelsAnswer) => void>()
  const listeners: Array<(state: ModelsState) => void> = []
  channel.addEventListener('message', (event) => {
    const answer = answerOf(event.data)
    if (answer === undefined) return
    // An answer to another page's ask is not this page's: only its own asks and the host's pushes are taken.
    const resolve = waiting.get(answer.id)
    if (resolve === undefined && answer.id !== PUSHED) return
    waiting.delete(answer.id)
    if (answer.ok) for (const listener of listeners) listener(answer.state)
    resolve?.(answer)
  })
  const send = async (ask: Ask): Promise<ModelsAnswer> => {
    const id = newId()
    const answered = new Promise<ModelsAnswer>((resolve) => { waiting.set(id, resolve) })
    channel.postMessage({ ...ask, id } as ModelsAsk)
    return await answered
  }
  return {
    send,
    state: async () => {
      const late = new Promise<undefined>((resolve) => { after(() => { resolve(undefined) }, waitMs) })
      const answer = await Promise.race([send({ type: 'state' }), late])
      return answer?.ok === true ? answer.state : undefined
    },
    onState: (listener) => { listeners.push(listener) }
  }
}
