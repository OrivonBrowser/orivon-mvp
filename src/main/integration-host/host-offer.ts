// What the browser lends one host, once: a few files and sealed texts that the host's own page imports into its own storage. It is how a packet carries a
// one-time move into its principal's storage, since main cannot write a partition's file system and the host's page has no other door to main. The offer is
// served by the host's own session as three same-origin paths under `OFFER_PATH`, to the one document that session runs: the page reads the list, reads each file,
// and says what it imported, which is what lets the package that made the offer finish. A package that has an offer it cannot fill yet says so, and the list is then
// answered "not ready" (503) and the package asked again at each ask, apart from "none" (404), so a page never mistakes an offer that is coming for no offer. A package whose
// earlier node is owed and cannot be carried says so (`offerFailed`): the list is answered "failed" (409) with a closed code, never "none", so the page leaves its node down. Nothing
// here knows what is offered, who made it or where the files lie; a text is whatever the package sealed for the principal, so only that principal can open it. No
// Electron, so the rules run under plain vitest.
import { originFromUrl } from '../../broker/policy/origin.js'
import { MAX_REPORT_KEYS, MAX_REPORT_TEXT, OFFER_DONE, OFFER_FAILED, OFFER_FAILED_STATUS, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY, OFFER_NOT_READY_STATUS, OFFER_PATH, OFFER_REPORT, OFFER_VALUES, failureCode, importedOf } from '../../integrations/host-offer-wire.js'
import type { Imported, Offered } from '../../integrations/host-offer-wire.js'
import type { AppRequestHandler } from '../../loader/serve/serve.js'

const MAX_DONE_BYTES = 1024 * 1024

export interface HostOffer {
  readonly offered: Offered
  /** The bytes of one offered file, or undefined for a path that is not in the offer. */
  readonly read: (path: string) => Promise<ReadableStream<Uint8Array> | undefined>
  /** The page's word, once. It never rejects with anything the page can read: a failure is the package's to record. */
  readonly imported: (said: Imported) => Promise<void>
}

/** What a package answers when the earlier node it lends is owed and cannot be carried: `why` is a closed code (`failureCode`), never a path, a secret or a thrown message. */
export interface OfferFailed {
  readonly failed: string
}

/** The answer of a package whose earlier node cannot be carried, for the reason `why` (any other word than a code is made `refused`). */
export const offerFailed = (why: string): OfferFailed => ({ failed: failureCode(why) })

const isFailed = (offer: HostOffer | OfferFailed): offer is OfferFailed => 'failed' in offer

/** What a maker that throws is answered as: its package has no word, so the node is not started over whatever it owes. */
const MAKER_ERROR = 'offer-error'

/**
 * The offer of a host that starts now; `OFFER_NOT_READY` while the package has an offer it cannot fill yet (it is asked again at each ask of the list, until it answers
 * anything else); `offerFailed` while its earlier node is owed and cannot be carried (the list says so, and the page's node stays down); undefined for a host with none.
 * Read at each start, so a finished offer is not made again.
 */
export type OfferMaker = () => Promise<HostOffer | OfferFailed | typeof OFFER_NOT_READY | undefined>

/**
 * What a package keeps current for its host: texts it answers as they stand at each ask, such as a switch of the person's. They are served at `OFFER_VALUES` for as long as the host runs, apart from
 * the offer: the one-time move ends with the page's word and these do not. A reader that throws is answered 500 and nothing of it reaches the page. Nothing here knows what the texts are.
 */
export type OfferValues = () => Readonly<Record<string, string>>

/**
 * What a page tells its package about itself: each value a switch, a finite number or a short text. The package that lent the host takes it as it stands; it is data the page chose to say, never a command, so the
 * package decides what any of it changes. Nothing here knows what the values are.
 */
export type PageReport = Readonly<Record<string, string | number | boolean>>

/** What a package does with a report the page made: it never throws into the page, whatever it does. */
export type OfferReport = (report: PageReport) => void

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

const refused = (status: number): Response => new Response(null, { status, headers: { 'cache-control': 'no-store' } })

/**
 * Whether a request is the page's own fetch: the headers a browser puts on a request say where it came from, and one that says anything but "this origin's
 * script" is refused. A request with none of them (a handler called directly) is judged by the origin in its address alone.
 */
function isOwnFetch (request: Request, origin: string): boolean {
  const site = request.headers.get('sec-fetch-site')
  const destination = request.headers.get('sec-fetch-dest')
  const from = request.headers.get('origin')
  return (site === null || site === 'same-origin') && (destination === null || destination === 'empty') && (from === null || from === origin)
}

/**
 * `next` with the offer answered ahead of it, for requests to `origin` only. `first` is what the maker answered at the host's start; while it is `OFFER_NOT_READY` the
 * list is answered "not ready" and `make` is asked again at each ask of the list (one ask at a time), until it answers an offer, which is then served, a failure, which is
 * answered "failed" for the rest of the start (no file is served and no word taken), or none, after which the paths fall through to `next`. The offer ends with the page's word: after it every path under `OFFER_PATH` falls through to `next` as a path nobody
 * serves. Only a GET of the list, a GET of an offered file and a POST of the word are answered, and only to the page's own fetch.
 */
export function withOffer (next: AppRequestHandler, origin: string, first: HostOffer | OfferFailed | typeof OFFER_NOT_READY, make: OfferMaker = async () => OFFER_NOT_READY, flush?: () => void): AppRequestHandler {
  let offer: HostOffer | OfferFailed | typeof OFFER_NOT_READY | undefined = first
  let ended = false
  let asking: ReturnType<OfferMaker> | undefined
  /** The maker's next answer. A maker that throws answers "failed": the package that lent it records why, and the page's node is never started over what it may owe. */
  const askAgain = async (): ReturnType<OfferMaker> => {
    asking ??= make().catch((): OfferFailed => offerFailed(MAKER_ERROR)).then((made) => {
      offer = made
      asking = undefined
      return made
    })
    return await asking
  }
  return async (request) => {
    const url = new URL(request.url)
    if (ended || offer === undefined || !url.pathname.startsWith(OFFER_PATH) || originFromUrl(request.url) !== origin) return await next(request)
    if (!isOwnFetch(request, origin)) return refused(403)
    const isList = url.pathname === OFFER_INDEX && request.method === 'GET'
    const current = offer === OFFER_NOT_READY && isList ? await askAgain() : offer
    if (current === OFFER_NOT_READY) return isList ? json(OFFER_NOT_READY_STATUS, { state: OFFER_NOT_READY }) : refused(404)
    if (current === undefined) return await next(request)
    if (isFailed(current)) return isList ? json(OFFER_FAILED_STATUS, { state: OFFER_FAILED, why: current.failed }) : refused(404)
    if (isList) return json(200, current.offered)
    if (url.pathname === OFFER_FILE && request.method === 'GET') {
      const path = url.searchParams.get('path')
      const body = path === null || !current.offered.files.some((file) => file.path === path) ? undefined : await current.read(path).catch(() => undefined)
      return body === undefined ? refused(404) : new Response(body, { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } })
    }
    if (url.pathname === OFFER_DONE && request.method === 'POST') {
      const text = await request.text().catch(() => '')
      if (text.length > MAX_DONE_BYTES) return refused(413)
      let said: Imported | undefined
      try {
        said = importedOf(JSON.parse(text))
      } catch {
        said = undefined
      }
      if (said === undefined) return refused(400)
      ended = true
      // The package removes its copies on a yes, and what the page wrote reaches the disk a little later: it is asked to now.
      if (said.ok) {
        try { flush?.() } catch (error) { console.warn(`[integrations] the page's storage was not flushed: ${String(error)}`) }
      }
      try {
        await current.imported(said)
      } catch {
        return refused(500)
      }
      return refused(204)
    }
    return refused(404)
  }
}

/**
 * `next` with the host's values answered ahead of it, for requests to `origin` only: a GET of `OFFER_VALUES` is answered `{ values }` as `read` gives them now, and only to the page's own fetch.
 * It stands outside `withOffer`, so the end of the offer never ends it; every other request, the offer's paths included, goes on to `next`.
 */
export function withValues (next: AppRequestHandler, origin: string, read: OfferValues): AppRequestHandler {
  return async (request) => {
    const url = new URL(request.url)
    if (url.pathname !== OFFER_VALUES || originFromUrl(request.url) !== origin) return await next(request)
    if (!isOwnFetch(request, origin)) return refused(403)
    if (request.method !== 'GET') return refused(404)
    try {
      return json(200, { values: read() })
    } catch {
      return refused(500)
    }
  }
}

const MAX_REPORT_BYTES = 4 * 1024

/** The report a body holds, or undefined when it is not an object of at most `MAX_REPORT_KEYS` scalar values, no text over `MAX_REPORT_TEXT` and no number that is not finite. */
export function reportOf (text: string): PageReport | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  const held = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>)['report'] : undefined
  if (typeof held !== 'object' || held === null || Array.isArray(held)) return undefined
  const entries = Object.entries(held as Record<string, unknown>)
  if (entries.length > MAX_REPORT_KEYS) return undefined
  const taken: Record<string, string | number | boolean> = {}
  for (const [key, value] of entries) {
    if (key.length === 0 || key.length > MAX_REPORT_TEXT) return undefined
    const scalar = typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= MAX_REPORT_TEXT)
    if (!scalar) return undefined
    taken[key] = value as string | number | boolean
  }
  return taken
}

/**
 * `next` with the page's report taken ahead of it, for requests to `origin` only: a POST of `OFFER_REPORT` is handed to `take` and answered 204, and only when it is the page's own fetch. It stands outside
 * `withOffer`, so the end of the offer never ends it; every other request goes on to `next`.
 */
export function withReport (next: AppRequestHandler, origin: string, take: OfferReport): AppRequestHandler {
  return async (request) => {
    const url = new URL(request.url)
    if (url.pathname !== OFFER_REPORT || originFromUrl(request.url) !== origin) return await next(request)
    if (!isOwnFetch(request, origin)) return refused(403)
    if (request.method !== 'POST') return refused(404)
    const text = await request.text().catch(() => '')
    if (text.length > MAX_REPORT_BYTES) return refused(413)
    const report = reportOf(text)
    if (report === undefined) return refused(400)
    try {
      take(report)
    } catch {
      return refused(500)
    }
    return refused(204)
  }
}
