// What the browser lends one host, once: a few files and sealed texts that the host's own page imports into its own storage. It is how a packet carries a
// one-time move into its principal's storage, since main cannot write a partition's file system and the host's page has no other door to main. The offer is
// served by the host's own session as three same-origin paths under `OFFER_PATH`, to the one document that session runs: the page reads the list, reads each file,
// and says what it imported, which is what lets the package that made the offer finish. A package that has an offer it cannot fill yet says so, and the list is then
// answered "not ready" (503) and the package asked again at each ask, apart from "none" (404), so a page never mistakes an offer that is coming for no offer. Nothing
// here knows what is offered, who made it or where the files lie; a text is whatever the package sealed for the principal, so only that principal can open it. No
// Electron, so the rules run under plain vitest.
import { originFromUrl } from '../../broker/policy/origin.js'
import { OFFER_DONE, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY, OFFER_NOT_READY_STATUS, OFFER_PATH, importedOf } from '../../integrations/host-offer-wire.js'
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

/**
 * The offer of a host that starts now; `OFFER_NOT_READY` while the package has an offer it cannot fill yet (it is asked again at each ask of the list, until it answers
 * anything else); undefined for a host with none. Read at each start, so a finished offer is not made again.
 */
export type OfferMaker = () => Promise<HostOffer | typeof OFFER_NOT_READY | undefined>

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
 * list is answered "not ready" and `make` is asked again at each ask of the list (one ask at a time), until it answers an offer, which is then served, or none, after
 * which the paths fall through to `next`. The offer ends with the page's word: after it every path under `OFFER_PATH` falls through to `next` as a path nobody
 * serves. Only a GET of the list, a GET of an offered file and a POST of the word are answered, and only to the page's own fetch.
 */
export function withOffer (next: AppRequestHandler, origin: string, first: HostOffer | typeof OFFER_NOT_READY, make: OfferMaker = async () => OFFER_NOT_READY): AppRequestHandler {
  let offer: HostOffer | typeof OFFER_NOT_READY | undefined = first
  let ended = false
  let asking: ReturnType<OfferMaker> | undefined
  /** The maker's next answer. A maker that throws has no offer: the package that lent it records why. */
  const askAgain = async (): ReturnType<OfferMaker> => {
    asking ??= make().catch((): undefined => undefined).then((made) => {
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
