// What a sealed host's session answers, in plain TypeScript: its own pinned bundle and nothing else, and which requests the
// session lets leave its handler at all. No Electron import, so both run under plain vitest.
import { originFromUrl } from '../../broker/policy/origin.js'
import type { LoaderStorage } from '../../loader/index.js'
import { createAppRequestHandler, resolveVerifiedBundle } from '../../loader/serve/serve.js'
import type { AppRequestHandler } from '../../loader/serve/serve.js'
import { createComponentHandler } from './component-handler.js'
import type { ComponentSource } from './component-handler.js'
import { offerFailed, withOffer, withReport, withValues } from './host-offer.js'
import type { OfferReport } from './host-offer.js'
import type { OfferMaker, OfferValues } from './host-offer.js'

/** Where a host reads the integration's files, and the bundle it must find there. */
export interface HostSource {
  readonly storage: LoaderStorage
  /** The hash the verified pin must carry. A pin with another hash is a bundle nobody accepted for this host, and is refused whole. */
  readonly bundleHash: string
  /** Set for a host that runs a component: it then serves that component's checked files and its own document, not the bundle's pages. */
  readonly component?: ComponentSource
  /** Set for a host a package lends something once (`host-offer.ts`): asked at each start, and its answer is served beside the bundle for that start. */
  readonly offer?: OfferMaker
  /** Set for a host a package keeps texts current for (`host-offer.ts`): served for as long as the host runs, whatever became of the offer. */
  readonly values?: OfferValues
  /** Set for a host whose package takes what the page tells it about itself (`host-offer.ts`): taken for as long as the host runs. */
  readonly report?: OfferReport
  /** Writes the page's storage to disk, asked when the page says it holds what an offer lent it. */
  readonly flush?: () => void
}

const refusal = (reason: string): Response =>
  new Response(`Orivon: ${reason}`, { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })

/**
 * The sandbox every answer of a host carries. The page keeps its scripts, its own origin and so its storage; without `allow-modals`
 * the engine ignores window.print(), which `disableDialogs` does not cover, so a page nobody sees cannot raise the system's print dialog.
 * A sandboxed document whose opener policy is not unsafe-none is a network error, so a host is never cross-origin isolated:
 * the answer's opener policy is dropped, and an offscreen page has no opener or popup to isolate from.
 */
export const HOST_SANDBOX = 'sandbox allow-scripts allow-same-origin allow-forms'

/** The answer with the sandbox added to the page's policy, whatever it is: a document of any kind may be the entry. */
function sandboxed (response: Response): Response {
  // A network error carries no headers, and these statuses carry no body.
  if (response.type === 'error') return response
  const headers = new Headers(response.headers)
  headers.delete('cross-origin-opener-policy')
  const policy = headers.get('content-security-policy')
  headers.set('content-security-policy', policy === null || policy === '' ? HOST_SANDBOX : `${policy}; ${HOST_SANDBOX}`)
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, { status: response.status, statusText: response.statusText, headers })
}

/**
 * The handler of one host start. The pin is resolved and verified once, here, and handed to the loader's own handler, so the
 * tree that was hashed is the tree that is served; a session outlives an uninstall, a reinstall and an update, so a host
 * builds a fresh handler every time it starts and never reuses one. The handler is given no reach, no grant and no header of
 * its own: a request for any other origin is refused, and the page's policy is the loader's baseline for a bundle that holds
 * nothing, and every answer is sandboxed (`HOST_SANDBOX`). A service worker's script is refused, because a worker can answer the
 * entry from its cache, and the document a worker serves never reaches this handler.
 */
export async function createHostHandler (source: HostSource, origin: string): Promise<AppRequestHandler> {
  const handler = await handlerOf(source, origin)
  // An offer that cannot be made leaves the host's bundle as it is, and the door answers "failed": the package that lent it records why, and the page's node is not started
  // over an earlier one that may be owed. One that is not ready yet is asked again by the page's asks.
  const make = source.offer
  const offer = await make?.().catch(() => offerFailed('offer-error'))
  const offered = make === undefined || offer === undefined ? handler : withOffer(handler, origin, offer, make, source.flush)
  const valued = source.values === undefined ? offered : withValues(offered, origin, source.values)
  const served = source.report === undefined ? valued : withReport(valued, origin, source.report)
  return async (request) => sandboxed(await served(request))
}

async function handlerOf (source: HostSource, origin: string): Promise<AppRequestHandler> {
  if (source.component !== undefined) return await createComponentHandler(source, origin, source.component)
  const resolved = await resolveVerifiedBundle(source.storage, origin)
  if (!resolved.ok) return async () => refusal(resolved.reason)
  if (resolved.pin.bundleHash !== source.bundleHash) return async () => refusal('the files held for this integration are not the ones that were accepted')
  const serve = await createAppRequestHandler(source.storage, origin, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, resolved)
  return async (request) => request.headers.get('service-worker') === 'script' ? refusal('an integration page runs no service worker') : await serve(request)
}

/**
 * Whether the seal lets a request through the session. Only the integration's own origin passes, `data:` and `blob:` (bytes the
 * page already holds), and nothing else: not a WebSocket of any host, not another origin, and not plain http unless the
 * integration's own origin is plain http, which the same handler answers.
 */
export function sealVerdict (url: string, ownOrigin: string): 'allow' | 'cancel' {
  if (url.startsWith('data:') || url.startsWith('blob:')) return 'allow'
  return originFromUrl(url) === ownOrigin ? 'allow' : 'cancel'
}
