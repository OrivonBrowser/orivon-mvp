// What the Swarm package's page in the browser's main process and the node's page say to each other about the node the person named, over the two doors every host has (`../../../integrations/host-offer-wire.ts`):
// the browser lends the page a text under `REQUEST_VALUE` while a request of the person's waits (a check, a choice, forgetting), and the page tells the browser what it holds and how the last request ended in the
// flat scalars of a report. The page is the keeper: it decides every answer, holds the token and sends the requests to the node. The token is in the request only while a check waits. Pure data and checks.
import type { NodeKind } from '../publisher/ports.js'
import type { NodeRoad } from '../publisher/own-node/address.js'
import type { OwnNodeReply, OwnNodeView } from '../publisher/own-node/view.js'

/** The name the browser lends the request under. */
export const REQUEST_VALUE = 'own-node-request'

export type OwnNodeRequest =
  | { readonly id: string, readonly type: 'check', readonly url: string, readonly token: string }
  | { readonly id: string, readonly type: 'choose', readonly node: NodeKind }
  | { readonly id: string, readonly type: 'forget' }

const MAX_TEXT = 200

/** The request a lent text holds, or undefined when it is none. */
export function requestOf (text: string | undefined): OwnNodeRequest | undefined {
  if (text === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  const { id, type, url, token, node } = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>
  if (typeof id !== 'string' || id === '' || id.length > 64) return undefined
  if (type === 'forget') return { id, type }
  if (type === 'choose' && (node === 'builtin' || node === 'own')) return { id, type, node }
  return type === 'check' && typeof url === 'string' && typeof token === 'string' ? { id, type, url, token } : undefined
}

/** The report of `view`, and of the answer to request `id` when one ended: `own.*` keys of at most a few short texts and switches. */
export function reportOfView (view: OwnNodeView, answered?: { readonly id: string, readonly reply: OwnNodeReply }): Record<string, string | boolean> {
  return {
    'own.chosen': view.chosen,
    'own.named': view.named,
    'own.url': (view.url ?? '').slice(0, MAX_TEXT),
    'own.shown': (view.shown ?? '').slice(0, MAX_TEXT),
    'own.road': view.road ?? '',
    'own.tokenKept': view.tokenKept,
    'own.tokenLasts': view.tokenLasts,
    'own.checking': view.checking,
    'own.words': view.words.slice(0, MAX_TEXT),
    ...(answered === undefined ? {} : { 'own.answer.id': answered.id, 'own.answer.ok': answered.reply.ok, 'own.answer.words': answered.reply.words.slice(0, MAX_TEXT) })
  }
}

/** The view a report holds, or undefined when the report carries none. */
export function viewOfReport (report: Readonly<Record<string, string | number | boolean>>): OwnNodeView | undefined {
  const { 'own.chosen': chosen, 'own.named': named, 'own.url': url, 'own.shown': shown, 'own.road': road, 'own.tokenKept': tokenKept, 'own.tokenLasts': tokenLasts, 'own.checking': checking, 'own.words': words } = report
  if ((chosen !== 'own' && chosen !== 'builtin') || typeof named !== 'boolean' || typeof tokenKept !== 'boolean' || typeof tokenLasts !== 'boolean' || typeof checking !== 'boolean' || typeof words !== 'string') return undefined
  return {
    chosen, named, tokenKept, tokenLasts, checking, words,
    url: typeof url === 'string' && url !== '' ? url : undefined,
    shown: typeof shown === 'string' && shown !== '' ? shown : undefined,
    road: road === 'local' || road === 'route' ? road as NodeRoad : undefined
  }
}

/** The answer a report holds to a request, or undefined. */
export function answerOfReport (report: Readonly<Record<string, string | number | boolean>>): { readonly id: string, readonly ok: boolean, readonly words: string } | undefined {
  const { 'own.answer.id': id, 'own.answer.ok': ok, 'own.answer.words': words } = report
  return typeof id === 'string' && typeof ok === 'boolean' && typeof words === 'string' ? { id, ok, words } : undefined
}
