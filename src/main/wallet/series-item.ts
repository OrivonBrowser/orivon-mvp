// The wallet popover's row for a series a site asked for and the person confirmed: how it stands, how it ended and what it cost, in the browser's own words. A row is drawn from
// the record's state and from the reason each step ended with, and names the site by its address; nothing the site wrote (its title, its labels, the words a step carries for the
// site) is read, so a site cannot dress a failure up. The network's name and the symbol of the coin its fees are in are the words the Crypto read the series with, kept in the record;
// core names no network and no coin of its own. Pure: no Electron, no clock, no read. Tied to the popover.
import { parsePrincipal } from '../../broker/policy/principal.js'
import { formatUnits } from '../../payments/units.js'
import type { ReadNetwork } from './crypto-client.js'
import type { SeriesOverview, SeriesStepProgress } from './series-store.js'
import type { SeriesItemView, SeriesView } from './wallet-popover-view.js'
import { shown } from './wallet-popover-view.js'

/** Rows the popover draws; the oldest of the rest are counted, never drawn. */
export const SERIES_ROWS = 20

/** A network's title is a Crypto's text written inside a sentence of the browser's, so only letters, digits, spaces and hyphens are taken, 32 at most. */
const NETWORK_TITLE = /^(?=.*\S)[\p{L}\p{N} -]{1,32}$/u

/** The site as the Activity list names it: the host of its origin. A principal that is no address is shown as it is, bounded. */
function siteWords (principal: string): string {
  const parsed = parsePrincipal(principal)
  const origin = parsed?.kind === 'site' || parsed?.kind === 'integration' ? parsed.origin : principal
  try {
    return shown(new URL(origin).host, 60)
  } catch {
    return shown(origin, 60)
  }
}

/** What the steps cost in all, from the receipts of those that have one; empty when no receipt gave a cost this can read. */
function feesWords (steps: readonly SeriesStepProgress[], network: ReadNetwork | undefined): string {
  const costs = steps.flatMap((step) => step.cost !== null && /^0x[0-9a-f]+$/i.test(step.cost) ? [BigInt(step.cost)] : [])
  return costs.length === 0 ? '' : `Fees paid: ${feeAmount(costs.reduce((sum, cost) => sum + cost, 0n), network)}.`
}

/** A series records each cost in wei, the unit of 18 places; the fee is written rounded up to three significant digits, so it never reads less than was paid. */
const WEI_PLACES = 18
const FEE_DIGITS = 3

function feeAmount (wei: bigint, network: ReadNetwork | undefined): string {
  const step = 10n ** BigInt(Math.min(WEI_PLACES, Math.max(0, wei.toString().length - FEE_DIGITS)))
  const figure = formatUnits((wei + step - 1n) / step * step, WEI_PLACES)
  return network?.coin === undefined ? `${figure} of the network's own coin` : `${figure} ${shown(network.coin, 12)}`
}

const joined = (...parts: readonly string[]): string => parts.filter((part) => part !== '').join(' ')

/** Where a step that did not mine stands: handed to the node (`failed`, which the sender writes for a transaction it sent or tried to send) or never sent. */
const wasOut = (step: SeriesStepProgress): boolean => step.state === 'failed'

/** The headline of a step that stopped the series, from its reason alone. `at` and `of` are its place and the count; `before` says no transaction of it was sent. */
function stoppedWords (step: SeriesStepProgress, at: number, of: number, network: string, mineMinutes: number): string {
  const place = `step ${String(at)} of ${String(of)}`
  const where = wasOut(step) ? `Stopped at ${place}` : `Stopped before ${place}`
  switch (step.reason) {
    case 'reverted': return `${where}: the transaction was reverted.`
    case 'no-status': return `${where}: it was mined, but the network did not say whether it worked.`
    case 'check-failed': return `${where}: a condition the site set no longer held.`
    case 'check-unreadable': return `${where}: your Ethereum node did not answer the check of a condition.`
    case 'not-mined': return `Step ${String(at)} of ${String(of)} was not in a block within ${String(mineMinutes)} minute${mineMinutes === 1 ? '' : 's'}. It may still be mined.`
    case 'refused': return `${where}: the Ethereum network refused the transaction.`
    case 'unanswered': return `${where}: the node did not answer, so the transaction may or may not have been sent. It is not sent again.`
    case 'replaced': return `${where}: another transaction from your address took its place.`
    case 'network-changed': return wasOut(step) ? `${where}: your Ethereum network changed. The transaction may still be mined on ${network}.` : `${where}: your Ethereum network changed.`
    case 'revoked': return `${where}: you removed the site's permission.`
    default: return `${where}: something went wrong in this browser.`
  }
}

/** The row of one series. */
export function seriesItemOf (overview: SeriesOverview): SeriesItemView {
  const { progress } = overview
  const { steps, chainId } = progress
  const of = steps.length
  const site = siteWords(overview.site)
  const item = (now: string, then: string, actions: SeriesItemView['actions'] = []): SeriesItemView => ({ id: overview.id, site, status: progress.state, now, then, actions })
  const fees = feesWords(steps, overview.network)
  // A record with no name for its network, or one that is no plain name, is drawn by the number it was asked under, never a guess.
  const title = overview.network?.title
  const network = title !== undefined && NETWORK_TITLE.test(title) ? title : `network ${String(chainId)}`
  /** The first step that did not mine: where a series that is not over stands, or got to. */
  const reached = steps.findIndex((step) => step.state !== 'mined')
  const next = reached === -1 ? of : reached + 1

  if (progress.state === 'sending') {
    const out = steps[reached]?.state === 'sent'
    return item(`Sending step ${String(next)} of ${String(of)}.`, out ? 'It is sent and waiting to be in a block.' : '', ['stop'])
  }
  if (progress.state === 'stopping') {
    const out = Math.max(0, steps.findIndex((step) => step.state === 'sent' || step.reason === 'unanswered')) + 1
    return item(joined(`Stopping: step ${String(out)} of ${String(of)} is already out, so it is waited for.`, out < of ? 'Nothing after it will be sent.' : ''), '')
  }
  if (progress.state === 'done') return item(of === 1 ? 'The transaction was sent and is in a block.' : `All ${String(of)} transactions were sent and are in blocks.`, fees)

  const stopped = steps.findIndex((step) => step.reason !== null)
  if (stopped !== -1) {
    const step = steps[stopped] as SeriesStepProgress
    const after = wasOut(step) ? (stopped + 1 < of ? 'Steps after it were not sent.' : '') : of - stopped === 1 ? 'It was not sent.' : 'It and the steps after it were not sent.'
    return item(stoppedWords(step, stopped + 1, of, network, overview.mineMinutes), joined(after, fees))
  }
  if (progress.state === 'failed') return item(`Stopped at step ${String(next)} of ${String(of)}: something went wrong in this browser.`, joined('Nothing more was sent.', fees))
  const by = overview.stoppedBy === 'the person' ? ' by you' : overview.stoppedBy === 'the site' ? ' by the site' : ''
  if (reached === 0) return item(`Stopped${by} before the first transaction was sent.`, joined('Nothing was sent.', fees))
  return item(`Stopped${by} after step ${String(reached === -1 ? of : reached)} of ${String(of)}.`, joined('The rest were not sent.', fees))
}

const NOT_OVER: ReadonlySet<string> = new Set(['sending', 'stopping'])

/** The popover's list of series, from the store's, oldest first: the ones not over first and each group newest first, at most `SERIES_ROWS` of them. */
export function seriesViewOf (overviews: readonly SeriesOverview[]): SeriesView {
  const newest = [...overviews].reverse()
  const ordered = [...newest.filter((each) => NOT_OVER.has(each.progress.state)), ...newest.filter((each) => !NOT_OVER.has(each.progress.state))]
  return {
    items: ordered.slice(0, SERIES_ROWS).map(seriesItemOf),
    active: ordered.filter((each) => NOT_OVER.has(each.progress.state)).length,
    hidden: Math.max(0, ordered.length - SERIES_ROWS)
  }
}
