// The real Fetch (fetch/bundle.ts's own type) over Electron's net.fetch --
// session-aware, unlike Node's global fetch.

import { Readable } from 'node:stream'
import type { IncomingMessage, Session } from 'electron'
import type { Fetch, FetchResponse } from '../fetch/bundle.js'
import type { RequestHeaders } from '../fetch/budget.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { classifyAddress, isPublicUnicast } from '../../broker/policy/address.js'
import { isInternetNameOnPath, pathAnswer } from '../../main/route/path-answer.js'
import { answeredByVerifierNow } from '../fetch/verifier-origin.js'
import { asOwnRead } from '../fetch/own-read.js'
import { answerRouteChallenge } from '../../main/route/lookup-session.js'
import { fetchSigningInToNames, ownDirectSession, ownRequestsSettled, ownRouteFor, ownSiteSession } from '../../main/route/own-requests.js'
import { FOUND_NAME_REFUSED, isFoundName } from '../../main/route/found-names.js'
import { relayLookup } from '../../main/route/name-relay/pinned-endpoint.js'
import { decideBeforeOwnRead } from '../../main/route/own-read-decision.js'
import { namesVerifierHost, refuseWhenProxySees } from '../../main/route/verifier-name-guard.js'
import { createRequestFetch } from './request-fetch.js'

export const electronFetch: Fetch = async (url, pinnedAddresses, signal, headers) => {
  // Dynamically imported: outside a real Electron process (i.e. under
  // vitest), `electron`'s entry point is a path STRING, and a top-level
  // import would silently bind `undefined` rather than throw -- same
  // reasoning as main/browsing/favicon-fetch.ts and main/update-check-runner.ts.
  const { net } = await import('electron')

  // `pinnedAddresses` is install-origin.ts's validated literal set, resolved
  // via `electron/resolve.ts`'s `electronResolveHost` (Chromium's own
  // `net.resolveHost`, the SAME resolver and default session `net.fetch`
  // below will itself consult) -- never node-adapters.ts's node:dns-based
  // one, so the guard and the fetch can no longer disagree about what a
  // hostname resolves to.
  //
  // WHAT IS NOT CLOSED, AND CANNOT BE WITH ELECTRON'S CURRENT API SURFACE:
  // neither `net.fetch` nor `net.request` exposes a way to pin a request's
  // underlying connection to a specific resolved address while keeping the
  // real hostname for TLS SNI/the Host header (confirmed against
  // node_modules/electron/electron.d.ts, electron 44): `request.setHeader`
  // explicitly refuses `Host`, `--host-resolver-rules` is a startup-only
  // global switch, not a per-request option, and neither `net.fetch`'s
  // `Response` nor `ClientRequest`'s own response exposes the remote address
  // a request actually connected to. Rewriting `url` to the IP literal
  // instead would break TLS/SNI for every real https host AND
  // fetch/bundle.ts's own same-origin check (A141: derived from this
  // REQUESTED url, so an IP-literal `url` could never match `canonicalOrigin`
  // either) -- so that is not an option either. Tracked as
  // docs/open-questions.md A66 -- this comment, not that entry, is what to
  // update if Electron ever adds such a hook.
  //
  // What IS still done here, on top of the shared resolver above:
  // re-resolve via `net.resolveHost` immediately before THIS request, and
  // refuse if the host no longer resolves as public. The asset loop can run
  // for up to BUNDLE_TIMEOUT_MS (30 minutes) after the guard's own
  // resolution; this re-check is what keeps each of possibly many later
  // fetches honest against a resolution that changed (a TTL genuinely
  // expiring, or a rebinding attacker exploiting exactly that) since the
  // guard ran. Residual window: purely temporal now (between this call and
  // net.fetch's own resolution a moment later, against the same
  // resolver/cache).
  //
  // `pinnedAddresses` itself is not compared literal-for-literal here on
  // purpose: an ordinary CDN may legitimately rotate to a different, still-
  // public address between the guard and this call, and rejecting that
  // would break real installs for no security gain -- the property that
  // matters is "still public", not "still this exact address".
  const hostname = new URL(url).hostname
  // An internet name a resolver above the engine answers is read as any other site, and judged below, whatever the front has decided for it.
  if (answeredByVerifierNow(url) && !isInternetNameOnPath(hostname)) return await netFetch(url, signal, headers)
  // Through the tunnel the far end resolves the name: a lookup here would show it to this computer's resolver, and its answer is not what gets dialled.
  if (ownRouteFor(new URL(url).origin) === 'tunnel' && classifyAddress(hostname) === 'unparseable') return await netFetch(url, signal, headers)
  if (classifyAddress(hostname) === 'unparseable') {
    // The chain says what an internet name on the integration path is; a name of the verifier's own is never looked up here.
    const answered = await pathAnswer(hostname)
    // A name under a found domain is looked up by its carrier alone, never by Chromium's resolver here: the tunnel that carries it resolves it at the far end, which is the branch above.
    if (answered === undefined && isFoundName(hostname)) throw new Error(FOUND_NAME_REFUSED)
    // While the name relay runs it carries this request and looks the name up through the proxy: this computer's resolver is not asked, and the addresses judged are the ones the relay dials.
    const relay = relayLookup()
    const addresses = answered ?? (relay === undefined
      ? (await net.resolveHost(hostname)).endpoints.map((endpoint) => endpoint.address)
      : await relay(hostname, `${new URL(url).origin}/`))
    if (addresses.length === 0) {
      throw new Error(`install origin's host resolved to no addresses immediately before fetching: ${hostname}`)
    }
    for (const address of addresses) {
      if (!isPublicUnicast(address)) {
        throw new Error(`install origin's host no longer resolves to a public address immediately before fetching: ${hostname}`)
      }
    }
  } else if (pinnedAddresses.length === 0 || !isPublicUnicast(hostname)) {
    // Defensive only: fetch/bundle.ts never reaches here with a literal host
    // the guard did not already accept, and a literal has nothing to
    // re-resolve. Kept so this function's own contract does not silently
    // depend on that invariant holding forever.
    throw new Error(`install origin's host is not a public address literal: ${hostname}`)
  }

  return await netFetch(url, signal, headers)
}

/** Redirect hops one asset fetch may follow. A static host needs one or two (`/index.html` -> `/`, `/app` -> `/app/`). */
export const MAX_REDIRECTS = 5

/**
 * Why a redirect from `requestedUrl` to `redirectUrl` must not be followed,
 * or null if it may: it stays on the requested origin (scheme, host and
 * port), and fewer than MAX_REDIRECTS hops have been taken. A cross-origin
 * hop is refused because fetch/bundle.ts pins every asset under the url it
 * REQUESTED (A141): only a same-origin hop keeps that true of the bytes.
 */
export function redirectRefusal (requestedUrl: string, redirectUrl: string, hopsTaken: number): string | null {
  if (hopsTaken >= MAX_REDIRECTS) return `more than ${String(MAX_REDIRECTS)} redirects from ${requestedUrl}`
  const from = originFromUrl(requestedUrl)
  const to = originFromUrl(redirectUrl)
  if (from === null || to !== from) return `redirected to another origin (${to ?? redirectUrl}) from ${requestedUrl}`
  return null
}

/** `body` that ends its request when cancelled: destroying Electron's response alone leaves the transfer, and its connection, open. */
function endingRequest (body: ReadableStream<Uint8Array>, end: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    async pull (controller) {
      const next = await reader.read()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel (reason) {
      end()
      await reader.cancel(reason).catch(() => {})
    }
  }, { highWaterMark: 0 })
}

/** Electron's IncomingMessage as the minimal `FetchResponse` fetch/budget.ts reads. `end` ends its request. */
function toFetchResponse (url: string, response: IncomingMessage, end: () => void): FetchResponse {
  const source = response as unknown as Readable
  // Paused first: a chunk already on its way would otherwise be handed to the stream after it has closed, which throws.
  const body = endingRequest(Readable.toWeb(source) as ReadableStream<Uint8Array>, () => { source.pause(); end() })
  return {
    ok: response.statusCode >= 200 && response.statusCode < 300,
    status: response.statusCode,
    url,
    headers: {
      get: (name) => {
        const value = response.headers[name.toLowerCase()]
        return value === undefined ? null : Array.isArray(value) ? value.join(', ') : value
      }
    },
    body,
    arrayBuffer: async () => await new Response(body).arrayBuffer()
  }
}

/**
 * The exact fetch electronFetch makes once the address guard above has
 * passed -- exported separately so a test can exercise its redirect handling
 * against a real server without also having to satisfy that guard, which no
 * local test server can ever pass (T12/A46 refuses every loopback literal).
 * See test/app-loading/e2e-loader-adapter.test.ts.
 *
 * `net.request`, not `net.fetch`: `net.fetch` offers only `redirect:
 * 'error'` (every redirect fails, including the `/index.html` -> `/` hop
 * Cloudflare Pages and Vercel answer with) or `'follow'` (a hop to anywhere
 * is followed unseen, and its `Response.url` is '' either way, A59/A141).
 * With `redirect: 'manual'` each hop is shown to `redirectRefusal` before
 * it is taken, and anything it refuses aborts the request -- so a response
 * reaching fetch/bundle.ts always came from the requested origin. CHANGING
 * THIS SILENTLY REOPENS THAT (`Fetch`'s own doc, fetch/budget.ts).
 *
 * cache: 'no-cache' -- the site is asked again for every file, so a copy the
 * session's HTTP cache still calls fresh never stands in for the current one:
 * the files of one bundle must all come from the same publication.
 *
 * credentials: 'omit' -- no cookie is read or written on the app's behalf
 * before it has any session relationship. No `session` option: Electron's
 * default session (AI recommendation, not an owner decision).
 */
export async function netFetch (url: string, signal: AbortSignal, headers?: RequestHeaders): Promise<FetchResponse> {
  const { net } = await import('electron')
  // While the setting is being applied the default session may still be direct or still on the front: the request waits, or is refused.
  await ownRequestsSettled()
  // A website with a tunnel of its own is fetched in that tunnel's profile session whatever the browser-wide setting says; a rejection means its route cannot be had, and nothing is fetched.
  const profile = await ownSiteSession(new URL(url).origin)
  // An origin set to off while the whole browser is on the tunnel is fetched on the system's proxy; otherwise the default session, which then is the tunnel's, whose front this request signs in to.
  const direct = ownRouteFor(new URL(url).origin) === 'direct' ? ownDirectSession() : undefined
  const used = direct ?? profile
  // A request for a name the verifier serves is refused when the session it is made in would send it to a proxy: that session is asked first.
  if (namesVerifierHost(url)) {
    const own = (used ?? (await import('electron')).session.defaultSession) as Session
    await refuseWhenProxySees(own, url)
    // Before the headers are given: a name nobody has decided gets no secret, and the verifier would hand the read to the shell when the shell serves the name.
    await decideBeforeOwnRead(own, url)
  }
  return await new Promise<FetchResponse>((resolve, reject) => {
    const request = net.request({ url, method: 'GET', credentials: 'omit', useSessionCookies: false, redirect: 'manual', cache: 'no-cache', ...(used === undefined ? {} : { session: used as Session }) })
    const asked = { url }
    request.on('login', (info, callback) => { answerRouteChallenge(info, callback, asked) })
    for (const [name, value] of Object.entries(asOwnRead(url, headers))) request.setHeader(name, value)
    let hops = 0
    let settled = false
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      request.abort()
      reject(error)
    }
    request.on('redirect', (_status, _method, redirectUrl) => {
      const refusal = redirectRefusal(url, redirectUrl, hops)
      if (refusal !== null) { fail(new Error(refusal)); return }
      hops += 1
      request.followRedirect()
    })
    request.on('response', (response) => {
      if (settled) return
      settled = true
      resolve(toFetchResponse(url, response, () => { request.abort() }))
    })
    request.on('error', (error) => { fail(error) })
    if (signal.aborted) { fail(new Error('aborted')); return }
    // Also after settling: aborting then tears down a body still streaming.
    signal.addEventListener('abort', () => { request.abort(); fail(new Error('aborted')) }, { once: true })
    request.end()
  })
}

/**
 * One request to the verifier's server for the origin of an app served live (serve/live-serve.ts), made as the
 * browser itself and not as any page: no credentials, no cache, a redirect an error rather than a hop taken
 * unseen, and the custom-scheme handler of an app's partition bypassed so the request reaches the network.
 *
 * Made where the site's own pages are: an app whose tunnel entry gives it a profile reads in that profile's session, so
 * the verifier reads and proves the name through that tunnel (the route mark the session's requests carry) and the read
 * never leaves by the shared session, nor shows the address of this computer.
 *
 * Marked as a file a page of the app asked for, so that every file of one load is read from the one mount of the site: a
 * read of the shell's own with no page behind it mounts the site for itself alone, name lookup included.
 */
export async function fetchFromVerifier (url: string, init: { readonly method: string, readonly headers: Record<string, string>, readonly signal: AbortSignal }): Promise<Response> {
  const { net, session } = await import('electron')
  await ownRequestsSettled()
  const profile = await ownSiteSession(new URL(url).origin) as Session | undefined
  if (namesVerifierHost(url)) {
    const own = profile ?? session.defaultSession
    await refuseWhenProxySees(own, url)
    await decideBeforeOwnRead(own, url)
  }
  const headers = asOwnRead(url, init.headers, { appPage: true })
  // `net.request`, which answers the front of the profile's tunnel itself: `net.fetch` cannot.
  if (profile !== undefined) return await createRequestFetch({ net, session: profile, answer: answerRouteChallenge })(url, { method: init.method, headers, signal: init.signal, redirect: 'error', cache: 'no-store' })
  return await fetchSigningInToNames(async (target, options) => await net.fetch(target, { ...options, credentials: 'omit', bypassCustomProtocolHandlers: true }))(url, { method: init.method, headers, signal: init.signal, redirect: 'error', cache: 'no-store' })
}
