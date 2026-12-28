// What the Swarm package's page in the browser's main process and the node's page say to each other about the node the person named, over the two doors every host has (`../../../integrations/host-offer-wire.ts`):
// the browser lends the page a text under `REQUEST_VALUE` while a request of the person's waits (a check, a choice, forgetting), and the page tells the browser what it holds and how the last request ended in the
// flat scalars of a report. The page is the keeper: it decides every answer, holds the token and sends the requests to the node. The token is in the request only while a check waits. Pure data and checks.
import type { NodeKind } from '../publisher/ports.js'
import type { NodeRoad } from '../publisher/own-node/address.js'
import type { OwnNodeReply, OwnNodeView } from '../publisher/own-node/view.js'
import { CHECK_OUTCOMES } from '../publisher/own-node/words.js'
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import { READ_BACKS, UPLOAD_OUTCOMES, VERDICT_KINDS } from '../publisher/stats.js'
import { createOwnNodeCounts } from './own-node-counts.js'
import type { OwnNodeCountsReading } from './own-node-counts.js'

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

/** The report's key of the last check; its presence marks a report as the counts' (`countsReportOf`). */
const LAST_CHECK = 'count.lastCheck'
/** The key whose presence marks a report as the verdicts' (`verdictsReportOf`): what the package's own check found is told apart from the counts, so each report stays within the door's key budget. */
const VERDICTS = 'count.verdicts'

/** The counts as flat numbers: `count.<kind>.<outcome>` for each that is not none, and `count.lastCheck`. At most the report door's key budget: 1, 5 checks, 8 uploads, 8 through the person's node and 4 read-backs. */
export function countsReportOf (reading: OwnNodeCountsReading): Record<string, string | number> {
  const out: Record<string, string | number> = { [LAST_CHECK]: reading.lastCheck }
  const put = (kind: string, counts: Readonly<Record<string, number>>): void => { for (const [outcome, count] of Object.entries(counts)) if (count > 0) out[`count.${kind}.${outcome}`] = count }
  put('check', reading.checks)
  put('upload', reading.uploads)
  put('own-upload', reading.ownUploads)
  put('read-back', reading.readBacks)
  return out
}

/** What the package's own check of the files found, as flat numbers: `count.verdict.<kind>` for each that is not none, and `count.verdicts` for all of them. */
export function verdictsReportOf (reading: OwnNodeCountsReading): Record<string, number> {
  const out: Record<string, number> = { [VERDICTS]: Object.values(reading.verdicts).reduce((sum, count) => sum + count, 0) }
  for (const [kind, count] of Object.entries(reading.verdicts)) if (count > 0) out[`count.verdict.${kind}`] = count
  return out
}

/** The reports the page tells the browser's side of its counts, each within the report door's budget: the counts, and the verdicts of its check. */
export function countsReportsOf (reading: OwnNodeCountsReading): Array<Record<string, string | number>> {
  return [countsReportOf(reading), verdictsReportOf(reading)]
}

/** Tells the browser's side the counts: each report whole, so one that is lost is made good by the next; a report that cannot be sent is dropped. */
export function tellCounts (reading: OwnNodeCountsReading, post: typeof fetch = fetch): void {
  for (const report of countsReportsOf(reading)) post(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report }) }).catch(() => {})
}

/**
 * The counts a report holds, laid over `before` (what the earlier reports said, for the part this one does not carry), or undefined when it is none of the counts' reports. A key that names no
 * outcome of its kind, or whose value is no whole number, is left out.
 */
export function countsOfReport (report: Readonly<Record<string, string | number | boolean>>, before: OwnNodeCountsReading = createOwnNodeCounts().reading()): OwnNodeCountsReading | undefined {
  const read = <K extends string>(kind: string, outcomes: readonly K[]): Record<K, number> => Object.fromEntries(outcomes.map((outcome) => {
    const value = report[`count.${kind}.${outcome}`]
    return [outcome, typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0]
  })) as Record<K, number>
  if (typeof report[VERDICTS] === 'number') return { ...before, verdicts: read('verdict', VERDICT_KINDS) }
  const last = report[LAST_CHECK]
  if (typeof last !== 'string' || (last !== 'never' && !(CHECK_OUTCOMES as readonly string[]).includes(last))) return undefined
  return { ...before, lastCheck: last as OwnNodeCountsReading['lastCheck'], checks: read('check', CHECK_OUTCOMES), uploads: read('upload', UPLOAD_OUTCOMES), ownUploads: read('own-upload', UPLOAD_OUTCOMES), readBacks: read('read-back', READ_BACKS) }
}
