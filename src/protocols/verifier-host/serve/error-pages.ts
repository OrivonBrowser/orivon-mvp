// The pages a protocol's tab shows instead of content, one per kind of failure.
// Each lead says only what that kind of failure establishes, and the detail
// line beneath it says the rest. Static text only: each is served with
// `default-src 'none'`, so nothing on it can run or load.

import type { ResolutionFailure } from '../../resolution/records.js'

export type ErrorPage = ResolutionFailure

export const ERROR_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'"

/** The failures a later attempt may pass: the page offers to make one. */
const MAY_PASS: ReadonlySet<ErrorPage> = new Set<ErrorPage>(['not-synced', 'unavailable'])

const PAGES: Readonly<Record<ErrorPage, { status: number, title: string, lead: string }>> = {
  'not-synced': {
    status: 503,
    title: 'Cannot verify this name yet',
    lead: "Orivon's Ethereum light client is not following the chain yet, so it cannot prove what this name points to. Nothing unverified is shown in the meantime."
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
  unsupported: {
    status: 501,
    title: 'This kind of site is not supported',
    lead: 'This name or address points to content this version of Orivon cannot load and verify.'
  }
}

function escapeHtml (text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`)
}

/** The soonest a page loads again, so that it never spins. */
const RELOAD_FLOOR_SECONDS = 3

/** When the page loads again for a failure that passes by itself in `retryInMs`: just after it, so that the attempt has begun. */
export function reloadSeconds (retryInMs: number): number {
  return Math.max(RELOAD_FLOOR_SECONDS, Math.ceil(retryInMs / 1000) + 1)
}

/** What a page offers when the person's own node could not serve the site: one load through public gateways, `href` being the link that says yes. */
export interface GatewayOffer {
  readonly href: string
  /** The site is in the tunnel, so a gateway would see the tunnel's exit and not this computer. */
  readonly tunnelled: boolean
}

function offerWords (tunnelled: boolean): string {
  return `Public IPFS gateways can serve this site instead. They would see ${tunnelled ? "the tunnel's exit address" : "this computer's address"} and which content you ask for, so Orivon asks first. Nothing has been sent to any gateway.`
}
const OFFER_SETTINGS = 'To read IPFS from public gateways every time, choose it in Settings under Web3 (IPFS source).'

/** A file the site gives Orivon to serve it by does not read: the site's fault, told apart from content Orivon cannot load. */
export const SITE_FILE_PAGE = { status: 500, title: 'This site has a mistake in it', lead: 'A file this site uses to say how it should be served cannot be read, so this address cannot be answered.' } as const

/** What a page that may pass says instead while the system's proxy asks for a sign-in nobody has given: nothing Orivon asks the network for gets through. */
export const PROXY_ASKS_PAGE = { title: 'Your proxy asks for a sign-in', lead: 'This computer reaches the internet through a proxy that wants a username and password, and Orivon has none for it. Until you sign in, Orivon cannot get what it needs to check this site, so nothing from it is shown.' } as const

/** The page for a failure while the proxy asks, or undefined for one that a sign-in would not change. No reload of its own: the shell loads the page again once the person has signed in, and its button is a load that has them asked again. */
export function renderProxyAsksPage (page: ErrorPage, shown: string): { status: number, html: string } | undefined {
  if (!MAY_PASS.has(page)) return undefined
  const { title, lead } = PROXY_ASKS_PAGE
  return { status: PAGES[page].status, html: document(title, '', `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(lead)}</p><p><code>${escapeHtml(shown)}</code></p><p><a class="retry" id="sign-in-to-proxy" href="">Sign in to the proxy</a></p>`) }
}

/** What a page that may pass says instead on a network that lets no longer answer through: trying again changes nothing there. */
export const CUT_SHORT_PAGE = {
  title: 'This network cuts connections short',
  lead: 'Short answers reach this computer, and longer ones stop part way. Some countries and internet providers do this to servers abroad. Orivon needs longer answers to check this site, so nothing from it is shown.',
  way: 'A VPN or a tunnel that works on this network opens this site. Tunnels are set up in Settings under Tunnels.'
} as const

/** The page for a failure on such a network, or undefined for one that another network would not change. */
export function renderCutShortPage (page: ErrorPage, shown: string, detail: string, reloadAfter?: number): { status: number, html: string } | undefined {
  if (!MAY_PASS.has(page)) return undefined
  const { title, lead, way } = CUT_SHORT_PAGE
  const refresh = reloadAfter === undefined ? '' : `<meta http-equiv="refresh" content="${String(reloadAfter)}">`
  return { status: PAGES[page].status, html: document(title, refresh, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(lead)}</p><p>${escapeHtml(way)}</p><p><code>${escapeHtml(shown)}</code></p><p class="detail">${escapeHtml(detail)}</p><p><a class="retry" href="">Try again</a></p>`) }
}

export function renderErrorPage (page: ErrorPage, shown: string, detail: string, offer?: GatewayOffer, reloadAfter?: number, siteFile = false): { status: number, html: string } {
  const { status, title, lead } = siteFile ? SITE_FILE_PAGE : PAGES[page]
  // A meta refresh is a navigation to this very address, which the policy above allows and which adds no history entry.
  const reloads = reloadAfter !== undefined && MAY_PASS.has(page)
  const refresh = reloads ? `<meta http-equiv="refresh" content="${String(reloadAfter)}">` : ''
  // Only the light client's wait is certain to end; content may never arrive.
  const waits = !reloads ? '' : page === 'not-synced' ? '<p>This page opens by itself as soon as it can.</p>' : '<p>Orivon tries again by itself in a moment.</p>'
  // No script runs here: a link to this very address is a navigation, which the verifier answers with a new attempt.
  const retry = MAY_PASS.has(page) ? '<p><a class="retry" href="">Try again</a></p>' : ''
  const gateways = offer === undefined ? '' : `<p>${escapeHtml(offerWords(offer.tunnelled))}</p><p><a class="retry" id="load-through-gateways" href="${escapeHtml(offer.href)}">Load through public gateways</a></p><p class="detail">${escapeHtml(OFFER_SETTINGS)}</p>`
  const body = `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(lead)}</p><p><code>${escapeHtml(shown)}</code></p><p class="detail">${escapeHtml(detail)}</p>${gateways}${waits}${retry}`
  return { status, html: document(title, refresh, body) }
}

function document (title: string, head: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark">${head}<title>${escapeHtml(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem}code{word-break:break-all}.detail{opacity:.7;font-size:13px}.retry{display:inline-block;padding:.4rem 1rem;border:1px solid currentColor;border-radius:6px;color:inherit;text-decoration:none}</style></head>
<body>${body}</body></html>
`
}
