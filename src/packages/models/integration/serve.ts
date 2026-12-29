// The host's end of the channel to the package's page. An ask is data from a document, so every field is checked here, and a refusal is answered in this file's words.
import { isEffortLevel } from '../../../standards/llm/model-types.js'
import { MODELS_CHANNEL, PUSHED } from '../gui-wire.js'
import type { ModelsAnswer, ModelsState } from '../gui-wire.js'
import { MAX_ADDRESS, MAX_KEY, MAX_MODELS, MAX_MODEL_ID, MAX_NAME } from './connection.js'
import type { ModelService, Outcome } from './service.js'

const WORDS: Readonly<Record<string, string>> = {
  'invalid-request': 'It did not work.',
  invalid: 'Check the name and the address, then try again.',
  'too-many': 'You have the most connections Orivon keeps. Remove one first.',
  'no-key': 'This service needs an API key.',
  'bad-key': 'That key cannot be used here.',
  'check-failed': 'The service did not answer the check.',
  'not-kept': 'The connection could not be kept on this computer, so nothing was added.',
  'not-local': 'A server is reached directly only on this computer or a home network: use localhost, 127.0.0.1 or an address such as 192.168.1.20.',
  'not-removed': 'It could not be removed from this computer, so it is still listed.',
  'not-saved': 'It could not be kept.',
  unavailable: 'Signing in is not available here.',
  busy: 'A sign-in is already waiting.',
  'unknown-connection': 'That connection is no longer here.',
  'unknown-model': 'That model is not on the connection\'s list.',
  'no-effort': 'The model that will run takes no such effort.'
}

const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max
const optional = (value: unknown, max: number): value is string | undefined => value === undefined || text(value, max)

/** What the service is asked to do for one message, or undefined for a message that is not an ask. */
function act (service: ModelService, ask: Record<string, unknown>): (() => Promise<Outcome> | Outcome) | undefined {
  const { type, connection, name, baseUrl, key, modelIds, on, direction, model, effort } = ask
  switch (type) {
    case 'state': return () => ({ ok: true })
    case 'add':
      if (typeof ask.kind !== 'string' || !text(name, MAX_NAME) || !optional(baseUrl, MAX_ADDRESS) || !optional(key, MAX_KEY)) return undefined
      if (modelIds !== undefined && !(Array.isArray(modelIds) && modelIds.length <= MAX_MODELS && modelIds.every((each) => text(each, MAX_MODEL_ID)))) return undefined
      return async () => await service.add({ kind: ask.kind as Parameters<ModelService['add']>[0]['kind'], name, ...(baseUrl === undefined ? {} : { baseUrl }), ...(key === undefined ? {} : { key }), ...(modelIds === undefined ? {} : { modelIds: modelIds as string[] }) })
    case 'paid': return typeof on === 'boolean' ? () => service.setPaid(on) : undefined
    case 'cancelSignIn': return () => service.cancelSignIn()
    case 'movedSeen': return () => service.movedSeen()
    case 'signIn': return optional(connection, 64) ? async () => await service.signIn(connection) : undefined
  }
  if (!text(connection, 64)) return undefined
  switch (type) {
    case 'change':
      if (!optional(name, MAX_NAME) || (on !== undefined && typeof on !== 'boolean') || (name === undefined && on === undefined)) return undefined
      return () => service.change(connection, { ...(name === undefined ? {} : { name }), ...(on === undefined ? {} : { on }) })
    case 'remove': return async () => await service.remove(connection)
    case 'order': return direction === 'up' || direction === 'down' ? () => service.order(connection, direction) : undefined
    case 'check': return async () => await service.check(connection)
    case 'resume': return () => service.resume(connection)
    case 'choose':
      if ((model !== undefined && model !== null && !text(model, MAX_MODEL_ID)) || (effort !== undefined && effort !== null && !isEffortLevel(effort)) || (model === undefined && effort === undefined)) return undefined
      return async () => await service.choose(connection, { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) })
  }
  return undefined
}

/** The answer to one message, or undefined for what carries no id to answer (the host's own pushes among them). */
export async function answerAsk (service: ModelService, state: () => Promise<ModelsState>, data: unknown): Promise<ModelsAnswer | undefined> {
  const ask = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  const { id } = ask
  if (typeof id !== 'string' || id === PUSHED || id.length > 64 || typeof ask.type !== 'string') return undefined
  const refused = (reason: string, words?: string): ModelsAnswer => ({ id, ok: false, reason, words: words ?? WORDS[reason] ?? 'It did not work.' })
  const run = act(service, ask)
  if (run === undefined) return refused('invalid-request')
  let outcome: Outcome
  try {
    outcome = await run()
  } catch {
    return refused('not-saved')
  }
  return outcome.ok ? { id, ok: true, state: await state() } : refused(outcome.reason, outcome.words)
}

export interface HostChannel {
  postMessage: (message: ModelsAnswer) => void
  addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void
}

/** Answers the page's asks and returns the push of the state as it is now. */
export function serveChannel (service: ModelService, state: () => Promise<ModelsState>, channel: HostChannel = new BroadcastChannel(MODELS_CHANNEL)): () => Promise<void> {
  channel.addEventListener('message', (event) => {
    void answerAsk(service, state, event.data).then((answer) => { if (answer !== undefined) channel.postMessage(answer) })
  })
  return async () => { channel.postMessage({ id: PUSHED, ok: true, state: await state() }) }
}
