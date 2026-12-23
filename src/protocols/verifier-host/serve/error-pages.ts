// The pages a protocol's tab shows instead of content, one per kind of failure, and the headers every page of the verifier's own is served with.
// Each lead says only what that kind of failure establishes, and the detail
// line beneath it says the rest. Static text only: each is served with
// `default-src 'none'`, so nothing on it can run or load.

import { CHECKED_BY_HEADER, CONTENT_ROOT_HEADER, FAILURE_HEADER, HELD_FAILURE, LOADED_UNDER_HEADER, VERIFIER_PAGE_HEADER } from '../../../loader/fetch/content-root.js'
import type { NameRecord, ResolutionFailure } from '../../resolution/records.js'
import { BUILTIN_ROWS, LOAD_ORDER_PLACE, rowWordsOf } from '../../resolution/load-order.js'
import type { InstalledRows, RowWords } from '../../resolution/load-order.js'
import { nameOf } from '../../../standards/record-reading.js'
import chainNodeModule from '../../../standards/official/eth-net-0-1.json'
import { installedSaysOf } from '../../row-says.js'
import type { RowSays } from '../../row-says.js'
import { shortDnslinkValue } from '../../resolution/pointer-text.js'
import { recordTypeOf } from '../../resolution/walk.js'
import { FRAME_ANCESTORS_SELF_CSP, PUBLIC_ADDRESS_CSP } from './send-body.js'

/**
 * `held`: the site is held back from a source Orivon cannot check until the person has answered a question about it. `held-node` and `held-resolver`: the same, because a node or an installed name resolver that does not prove its answers said where the name points.
 * `no-integration`: the address is written in a scheme that no integration serves now, or that one claims and does not answer.
 */
export type ErrorPage = ResolutionFailure | 'held' | 'held-node' | 'held-resolver' | 'no-integration'

/**
 * Every value `VERIFIER_PAGE_HEADER` takes: the kinds of `ErrorPage`, `opens-only` for the page that says a scheme opens only from a site, and `consent` for the
 * answer to the link that asks for a source (`gateway-offer.ts`).
 */
export type VerifierPage = ErrorPage | 'opens-only' | 'consent'

export const ERROR_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'"

/** What the headers of a page depend on besides its kind: whether the failure was a source that lied while none delivered the real bytes, and the root a name resolved to before the failure. */
export interface PageFacts {
  readonly sourceFault?: boolean
  readonly servedRoot?: string
  /** The row of the installed reader whose word is the check of `servedRoot` (`ServedFrom.checkedBy`), when it is. */
  readonly checkedBy?: string
  /** How `servedRoot` was loaded, in the words of the answers that serve its files (`LoadedUnder`), for a read made for a page: a 404 is told as checked only when this says the root was. */
  readonly loadedUnder?: string
  /** When the page loads again by itself, in seconds (`reloadSeconds`). */
  readonly reloadAfter?: number
}

/** The soonest a page loads again, so that it never spins. */
const RELOAD_FLOOR_SECONDS = 3

/** When the page loads again for a failure that passes by itself in `retryInMs`: just after it, so that the attempt has begun. */
export function reloadSeconds (retryInMs: number): number {
  return Math.max(RELOAD_FLOOR_SECONDS, Math.ceil(retryInMs / 1000) + 1)
}

/**
 * The headers of a page the verifier writes itself, `VERIFIER_PAGE_HEADER` among them, so a reader that is not a tab can tell it from the site's content.
 * `servedRoot` is set only for a failure reached after the name resolved to a root: a 404 that carries it says that root has no such path, where one without it may say the name has no content.
 * DESIGN.md says which other responses carry the header.
 */
export function errorPageHeaders (kind: Exclude<VerifierPage, 'consent'>, { sourceFault = false, servedRoot, checkedBy, loadedUnder, reloadAfter }: PageFacts = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `${ERROR_PAGE_CSP}; ${PUBLIC_ADDRESS_CSP}; ${FRAME_ANCESTORS_SELF_CSP}`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    [VERIFIER_PAGE_HEADER]: kind
  }
  if (kind === 'not-synced') headers['retry-after'] = String(reloadAfter ?? 10)
  // Only content that is itself wrong: a source that lied while none delivered the real bytes is a source problem, and says so only in the page.
  if (kind === 'unverifiable' && !sourceFault) headers[FAILURE_HEADER] = kind
  // Tells an app's loader to show this page, which says the person is being asked, instead of failing the load.
  if (kind === 'held' || kind === 'held-node' || kind === 'held-resolver') headers[FAILURE_HEADER] = HELD_FAILURE
  if (servedRoot !== undefined) headers[CONTENT_ROOT_HEADER] = servedRoot
  if (servedRoot !== undefined && checkedBy !== undefined) headers[CHECKED_BY_HEADER] = encodeURIComponent(checkedBy)
  if (servedRoot !== undefined && loadedUnder !== undefined) headers[LOADED_UNDER_HEADER] = loadedUnder
  return headers
}

/** The noun with the indefinite article it takes. */
const withArticle = (noun: string): string => `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`

/** The words with their first letter capitalised, to start a sentence. */
const capitalised = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`

/** What the person calls the node that answers the reads of a name, in the words its standard's module gives for what waits on it ("your <node>"). */
const YOUR_NODE = chainNodeModule.waitWords

/** The same without the leading "your", for a sentence that is about a node the person uses. */
const NODE_NOUN = YOUR_NODE.replace(/^your /, '')

/** The failures a later attempt may pass: the page offers to make one. */
const MAY_PASS: ReadonlySet<ErrorPage> = new Set<ErrorPage>(['not-synced', 'unavailable', 'held', 'held-node', 'held-resolver', 'no-integration'])

const PAGES: Readonly<Record<ErrorPage, { status: number, title: string, lead: string }>> = {
  'not-synced': {
    status: 503,
    title: 'Cannot verify this name yet',
    lead: `${capitalised(YOUR_NODE)} is not following the chain yet, so it cannot prove what this name points to. Nothing unverified is shown in the meantime.`
  },
  unverifiable: {
    status: 502,
    title: 'Cannot verify this site',
    lead: 'Something Orivon received for this site could not be verified against the content its name or address points to, so nothing from it is shown. Someone may be tampering with it.'
  },
  unavailable: {
    status: 502,
    title: 'Cannot check this site right now',
    lead: 'Orivon could not get what it needs to check this site, so nothing from it is shown.'
  },
  'not-found': {
    status: 404,
    title: 'Nothing here',
    lead: 'This name or address points to no content, or its content has no file at this path.'
  },
  'invalid-name': {
    status: 400,
    title: 'Not a name or address Orivon can look up',
    lead: 'This is not written in the one form its protocol uses, or is written in a form this version of Orivon refuses. Nothing was looked up.'
  },
  held: {
    status: 503,
    title: 'Orivon is asking before this site loads from its server',
    lead: "This name's next source is its server, which Orivon cannot check, and the site holds permissions it was given while its files were checked, so Orivon asks first. Answer the question above, or Try again to be asked again; you can also choose another source under Load from in the site panel."
  },
  'held-node': {
    status: 503,
    title: 'Orivon is asking before this site loads',
    lead: `${capitalised(withArticle(NODE_NOUN))} you use said where this name points, and it does not prove its answers, so Orivon cannot tell that the content is the one the name's owner chose. The site holds permissions it was given while its files were checked, so Orivon asks first. Answer the question above, or Try again to be asked again; you can also put a node that proves its answers first in Integrations.`
  },
  'held-resolver': {
    status: 503,
    title: 'Orivon is asking before this site loads',
    lead: "A name resolver you installed said where this name points, and it does not prove its answers, so Orivon cannot tell that the content is the one the name's owner chose. The site holds permissions it was given while its files were checked, so Orivon asks first. Answer the question above, or Try again to be asked again; you can also turn the name resolver off in Integrations."
  },
  'no-integration': {
    status: 404,
    title: 'No integration serves this address',
    lead: 'No integration that is on serves addresses written this way, so nothing was looked up. Turn one on in Settings, under Integrations, Protocols, then try again.'
  },
  unsupported: {
    status: 501,
    title: 'This kind of site is not supported',
    lead: 'This name or address points to content this version of Orivon cannot load and verify.'
  }
}

export function escapeHtml (text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`)
}

/** What a page offers when a source set to Ask, or the person's own node's failure, leaves one way on: one load through the row `row`, `href` being the link that says yes. */
export interface SourceOffer {
  readonly row: string
  readonly href: string
  /** The site is in the tunnel, so a gateway would see the tunnel's exit and not this computer. */
  readonly tunnelled: boolean
  /** The web server the row would load from, for an https or http row. */
  readonly server?: string
}

/** What the offer says the row would do and what it costs the person, before they press. A row an installed integration worded is worded by `installedOffer`, never here. */
function offerWords (offer: SourceOffer, words: RowWords | undefined): string {
  if (offer.row === 'https' || offer.row === 'http') {
    const server = offer.server === undefined ? 'Its server' : `Its server, ${offer.server},`
    const plain = offer.row === 'http' ? ', over plain HTTP, which anyone on the network can change' : ''
    return `${server} can serve this site instead${plain}. Orivon cannot check what a server sends, so it asks first. Nothing has been sent to the server.`
  }
  if (words === undefined) return 'Another source can serve this site instead, so Orivon asks first.'
  return `${words.source} can load this site instead. It would ask the ${words.badge} network's peers for it, so Orivon asks first. Nothing has been asked of it yet.`
}

/**
 * What the page says of a row an installed integration brought: the integration is named as every screen names it and the words its declaration gave are quoted as
 * its own, so a row that words itself as one of the browser's reads as what it is. The button and the line under it are the browser's.
 */
function installedOffer (says: RowSays, href: string, id: string, tunnelled: boolean): string {
  const exit = tunnelled ? ' This site is in the tunnel, so a source on the network would see the tunnel\'s exit address and not this computer\'s.' : ''
  const whose = says.preinstalled === true ? 'An integration that came with Orivon' : 'An integration you added'
  const lead = escapeHtml(`${whose}, ${says.integration}, can load this site instead, so Orivon asks first. Nothing has been asked of it yet.${exit}`)
  const said = `<p class="says">It says: <q>${escapeHtml(says.note)}</q></p>`
  const offered = says.offer === undefined ? '' : `<p class="says">It offers: <q>${escapeHtml(says.offer)}</q></p>`
  const hint = escapeHtml(`To load this way every time, set the row of ${says.integration} to On in ${LOAD_ORDER_PLACE.words}.`)
  return `<p>${lead}</p>${said}${offered}<p><a class="retry" id="${escapeHtml(id)}" href="${escapeHtml(href)}">Load it once</a></p><p class="detail">${hint}</p>`
}

function offerHtml (offer: SourceOffer, installed?: InstalledRows): string {
  const id = `load-through-${offer.row}`
  const says = installedSaysOf(offer.row, installed)
  if (says !== undefined) return installedOffer(says, offer.href, id, offer.tunnelled)
  const words = rowWordsOf(offer.row, installed)
  const hint = words === undefined ? '' : `<p class="detail">${escapeHtml(`To load this way every time, ${words.hint}.`)}</p>`
  return `<p>${escapeHtml(offerWords(offer, words))}</p><p><a class="retry" id="${escapeHtml(id)}" href="${escapeHtml(offer.href)}">${escapeHtml(words?.offer ?? 'Load it once')}</a></p>${hint}`
}

/** The website a name's owner lists (its `url` record), when it is one a person can follow. */
function listedWebsite (records: readonly NameRecord[]): string | undefined {
  for (const record of records) {
    if (record.pointer.kind !== 'link' || !URL.canParse(record.pointer.url)) continue
    const url = new URL(record.pointer.url)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
  }
  return undefined
}

/** What a name points to that this build cannot load yet, said as plainly as the record allows: a record of a type that no row loads, built in or installed, named as the type's data names it. */
function unsupportedLead (records: readonly NameRecord[], installed: InstalledRows = {}): string | undefined {
  const loaded = new Set<string>([...BUILTIN_ROWS.map((row) => row.type), ...Object.values(installed).map((row) => row.type)])
  for (const record of records) {
    const type = recordTypeOf(record)
    const name = type === undefined ? undefined : nameOf(type)
    if (type === undefined || name === undefined || loaded.has(type)) continue
    const where = record.pointer.kind === 'dnslink' && record.pointer.target !== undefined ? `its DNSLink value ${shortDnslinkValue(record.pointer.target)}` : record.key
    const key = where === undefined ? '' : ` (${where})`
    return `This name points to ${withArticle(name)} record${key}, which this version of Orivon cannot load yet.`
  }
  return undefined
}

/**
 * What the integration that serves the address said of why it failed: shown as an integration's words under its name and the site it came from, and
 * never as the browser's. An integration may give itself any name, so the line says what it is before it says the name.
 */
export interface IntegrationSays {
  readonly name: string
  /** The site that offered it; absent for one the browser carries. */
  readonly site?: string
  readonly said: string
}

const SOON_SECONDS = 61

/** What a page that may pass says instead while the system's proxy asks for a sign-in nobody has given: nothing Orivon asks the network for gets through. */
export const PROXY_ASKS_PAGE = { title: 'Your proxy asks for a sign-in', lead: 'This computer reaches the internet through a proxy that wants a username and password, and Orivon has none for it. Until you sign in, Orivon cannot get what it needs to check this site, so nothing from it is shown.' } as const

/** The page for a failure while the proxy asks, or undefined for one that a sign-in would not change. No reload of its own: the shell loads the page again once the person has signed in, and its button is a load that has them asked again. */
export function renderProxyAsksPage (page: ErrorPage, shown: string): { status: number, html: string } | undefined {
  if (!MAY_PASS.has(page)) return undefined
  const { title, lead } = PROXY_ASKS_PAGE
  return { status: PAGES[page].status, html: document(title, '', `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(lead)}</p><p><code>${escapeHtml(shown)}</code></p><p><a class="retry" id="sign-in-to-proxy" href="">Sign in to the proxy</a></p>`) }
}

function document (title: string, head: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark">${head}<title>${escapeHtml(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;overflow-wrap:anywhere}code{word-break:break-all}.detail{opacity:.7;font-size:13px}.says q{font-style:normal}.retry{display:inline-block;padding:.4rem 1rem;border:1px solid currentColor;border-radius:6px;color:inherit;text-decoration:none}</style></head>
<body>${body}</body></html>
`
}

export function renderErrorPage (page: ErrorPage, shown: string, detail: string, offer?: SourceOffer, records: readonly NameRecord[] = [], says?: IntegrationSays, installed?: InstalledRows, reloadAfter?: number): { status: number, html: string } {
  const { status, title } = PAGES[page]
  const lead = page === 'unsupported' ? unsupportedLead(records, installed) ?? PAGES[page].lead : PAGES[page].lead
  // A meta refresh is a navigation to this very address, which the policy above allows and which adds no history entry.
  const reloads = reloadAfter !== undefined && MAY_PASS.has(page)
  const refresh = reloads ? `<meta http-equiv="refresh" content="${String(reloadAfter)}">` : ''
  // Only the light client's wait is certain to end; content may never arrive. A wait of more than a minute is not "a moment".
  const waits = !reloads ? '' : page === 'not-synced' || reloadAfter > SOON_SECONDS ? '<p>This page opens by itself as soon as it can.</p>' : '<p>Orivon tries again by itself in a moment.</p>'
  // No script runs here: a link to this very address is a navigation, which the verifier answers with a new attempt.
  const retry = MAY_PASS.has(page) ? '<p><a class="retry" href="">Try again</a></p>' : ''
  const sources = offer === undefined ? '' : offerHtml(offer, installed)
  const website = page === 'not-found' ? listedWebsite(records) : undefined
  // The host never follows it: the person does, and nothing is sent with it.
  const listed = website === undefined ? '' : `<p>Its owner lists a website: <a href="${escapeHtml(website)}" rel="noreferrer">${escapeHtml(website)}</a></p>`
  // Its name, its site and its words are text the integration chose, so each is escaped and none can be taken for the browser's own lead.
  const from = says?.site === undefined ? '' : ` from <strong>${escapeHtml(says.site)}</strong>`
  const said = says === undefined ? '' : `<p class="says">The integration <strong>${escapeHtml(says.name)}</strong>${from} says: <q>${escapeHtml(says.said)}</q></p>`
  const body = `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(lead)}</p><p><code>${escapeHtml(shown)}</code></p><p class="detail">${escapeHtml(detail)}</p>${said}${listed}${sources}${waits}${retry}`
  return { status, html: document(title, refresh, body) }
}
