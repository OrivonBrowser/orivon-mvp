// The schemes a site serves for the pages it opens, while it is open: one scope for each, with the tabs in it, the token the shell
// stamps on those tabs' requests to the scheme's hosts, and the claim the address table holds while the scope is live. Pure over
// tab numbers and URLs, so it is tested with no window. Rationale: README.md.

import { ADDRESS_SUFFIX, SCHEME } from '../protocols/protocol.js'
import type { LoadingScreen } from '../protocols/protocol.js'
import type { SchemeClaim } from '../protocols/scheme-claims.js'

/** What a scope is for: the site that offers the integration, the declaration it chose, and the scheme it serves. */
export interface ScopeSite {
  readonly origin: string
  readonly declarationId: string
  /** The integration's name, as the loading screen shows it under the words it gives. */
  readonly name: string
  readonly scheme: string
  readonly followsNames: boolean
  readonly loadingScreen?: LoadingScreen
  /** Set when the declaration reaches a node (`reachesNode`): a website on a tunnel of its own is read through it only while the nodes run through that tunnel. */
  readonly reachesNode?: true
  /** The site as a person reads it ("fixa.eth"), for the page a load outside every scope gets. */
  readonly site: string
}

export interface ProtocolScope extends ScopeSite {
  /** The opaque value the shell stamps on the requests of the scope's tabs; only main holds it, and it is never in a claim. */
  readonly token: string
  /** What the claim and the host's calls name the scope by: opaque, and not the token. */
  readonly handle: string
}

export interface ProtocolScopesDeps {
  /** A new unguessable token. */
  readonly token: () => string
  /** A new handle: lower case letters and digits. */
  readonly handle: () => string
}

/** A request, as the shell sees it, for the token to stamp on it. */
export interface ScopedRequest {
  readonly tab: number | undefined
  /** The host the request is for. */
  readonly host: string
  /** The address of the page on top of the tab. */
  readonly top: string | undefined
  /** The request is the tab's own navigation, whose page is the request's own. */
  readonly mainFrame: boolean
}

export interface ProtocolScopes {
  /** Puts `tab` in the scope of `site`'s declaration for its scheme, making the scope when there is none. Undefined when another site's scope, or another declaration's, holds the scheme. */
  open: (site: ScopeSite, tab: number) => ProtocolScope | undefined
  /** Puts `tab` in the live scope `token` names, as a tab a page of the scope opened is. False for a token that is not live. */
  join: (token: string, tab: number) => boolean
  scopeOfTab: (tab: number) => ProtocolScope | undefined
  /** The token to stamp on `request`: only a tab in a scope, to a host of the scope's scheme, from a page of the scheme. */
  tokenFor: (request: ScopedRequest) => string | undefined
  /** The integration the live scope of `token` serves `scheme` with, when `handle` is that scope's; undefined for any other call. */
  principalOf: (handle: string, scheme: string, token: string | undefined) => { readonly origin: string, readonly declarationId: string } | undefined
  forSite: (origin: string, scheme: string) => ProtocolScope | undefined
  /** The live scope of `scheme`, whichever site it is for. */
  claimOf: (scheme: string) => ProtocolScope | undefined
  live: () => readonly ProtocolScope[]
  /** The claims of the live scopes, as the address table holds them. */
  claims: () => readonly SchemeClaim[]
  /** The live scope of `origin` for the scheme `url` is an address of, written as the person wrote it (`fixproto://hello`) or as served (`https://hello.fixproto.orivon/`). */
  forAddress: (origin: string | null, url: string) => ProtocolScope | undefined
  /** `tab` was opened by a page of `opener` (a tab in a scope, or a page of the scope's site at `openerOrigin`) to load `url`: it joins the scope when `url` is an address of the scope's scheme. */
  opened: (opener: number, openerOrigin: string | null, tab: number, url: string) => void
  /** `tab` committed a page at `url`: it leaves its scope unless the page is a page of the scope's scheme. A document with no address of its own (`about:blank`) is no page to leave for. */
  navigated: (tab: number, url: string) => void
  /** `tab` is gone. */
  gone: (tab: number) => void
  /** The site's last page closed, or the site was deleted or cleared: every scope it has ends. */
  endSite: (origin: string) => void
  /** The choice of one declaration ended: its scopes end. */
  endDeclaration: (origin: string, declarationId: string) => void
  endAll: () => void
  /** Told when the claims change. Returns how to stop. */
  onChange: (listener: () => void) => () => void
}

/** Whether `host` is `<label>.<scheme>.orivon` or the endpoint `<scheme>.orivon`: a host of the scheme's addresses, and nothing that only ends the same way. */
function isHostOf (host: string, scheme: string): boolean {
  if (!SCHEME.test(scheme)) return false
  const labels = host.toLowerCase().split('.')
  return (labels.length === 2 || labels.length === 3) && labels[labels.length - 1] === ADDRESS_SUFFIX && labels[labels.length - 2] === scheme && labels.every((label) => label !== '')
}

/** Whether `url` is an address of `scheme`: as written (`fixproto://hello`) or as it is served. */
function isAddressOf (url: string, scheme: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === `${scheme}:` || (parsed.protocol === 'https:' && isHostOf(parsed.hostname, scheme))
  } catch {
    return false
  }
}

function hostOfUrl (url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? parsed.hostname : undefined
  } catch {
    return undefined
  }
}

export function createProtocolScopes (deps: ProtocolScopesDeps): ProtocolScopes {
  const scopes = new Map<string, { readonly scope: ProtocolScope, readonly tabs: Set<number> }>()
  const tabs = new Map<number, string>()
  const listeners = new Set<() => void>()

  const changed = (): void => { for (const listener of [...listeners]) listener() }
  const byToken = (token: string | undefined): { readonly scope: ProtocolScope, readonly tabs: Set<number> } | undefined => token === undefined ? undefined : scopes.get(token)
  const ofScheme = (scheme: string): { readonly scope: ProtocolScope, readonly tabs: Set<number> } | undefined => [...scopes.values()].find((held) => held.scope.scheme === scheme)

  /** Ends the scopes `which` picks, forgetting their tabs, and tells the listeners once. */
  function end (which: (scope: ProtocolScope) => boolean): void {
    let ended = false
    for (const [token, held] of [...scopes]) {
      if (!which(held.scope)) continue
      for (const tab of held.tabs) tabs.delete(tab)
      scopes.delete(token)
      ended = true
    }
    if (ended) changed()
  }

  /** Takes `tab` out of its scope, ending the scope when no tab is left. */
  function leave (tab: number): void {
    const token = tabs.get(tab)
    if (token === undefined) return
    tabs.delete(tab)
    const held = scopes.get(token)
    held?.tabs.delete(tab)
    if (held !== undefined && held.tabs.size === 0) {
      scopes.delete(token)
      changed()
    }
  }

  function join (token: string, tab: number): boolean {
    const held = byToken(token)
    if (held === undefined) return false
    const before = tabs.get(tab)
    if (before !== undefined && before !== token) leave(tab)
    held.tabs.add(tab)
    tabs.set(tab, token)
    return true
  }

  return {
    open (site, tab) {
      const held = ofScheme(site.scheme)
      if (held !== undefined && (held.scope.origin !== site.origin || held.scope.declarationId !== site.declarationId)) return undefined
      // A tab is in one scope: the one it is put in now. The scope it leaves ends when it was the last tab there.
      const before = tabs.get(tab)
      if (before !== undefined && before !== held?.scope.token) leave(tab)
      if (held !== undefined) {
        held.tabs.add(tab)
        tabs.set(tab, held.scope.token)
        return held.scope
      }
      const scope: ProtocolScope = { ...site, token: deps.token(), handle: deps.handle() }
      scopes.set(scope.token, { scope, tabs: new Set([tab]) })
      tabs.set(tab, scope.token)
      changed()
      return scope
    },
    join,
    scopeOfTab: (tab) => byToken(tabs.get(tab))?.scope,
    tokenFor ({ tab, host, top, mainFrame }) {
      const scope = tab === undefined ? undefined : byToken(tabs.get(tab))?.scope
      if (scope === undefined || !isHostOf(host, scope.scheme)) return undefined
      if (mainFrame) return scope.token
      const page = hostOfUrl(top)
      return page !== undefined && isHostOf(page, scope.scheme) ? scope.token : undefined
    },
    principalOf (handle, scheme, token) {
      const scope = byToken(token)?.scope
      return scope !== undefined && scope.scheme === scheme && scope.handle === handle ? { origin: scope.origin, declarationId: scope.declarationId } : undefined
    },
    forSite: (origin, scheme) => [...scopes.values()].find((held) => held.scope.origin === origin && held.scope.scheme === scheme)?.scope,
    claimOf: (scheme) => ofScheme(scheme)?.scope,
    live: () => [...scopes.values()].map((held) => held.scope),
    claims: () => [...scopes.values()].map(({ scope }): SchemeClaim => ({
      scheme: scope.scheme,
      followsNames: scope.followsNames,
      ...(scope.loadingScreen === undefined ? {} : { loadingScreen: scope.loadingScreen }),
      ...(scope.reachesNode === true ? { reachesNode: true as const } : {}),
      onlyFrom: scope.site,
      by: { row: scope.handle, name: scope.name, site: scope.site }
    })),
    forAddress: (origin, url) => origin === null ? undefined : [...scopes.values()].find((held) => held.scope.origin === origin && isAddressOf(url, held.scope.scheme))?.scope,
    opened (opener, openerOrigin, tab, url) {
      const own = byToken(tabs.get(opener))?.scope
      const scope = own !== undefined && isAddressOf(url, own.scheme) ? own : [...scopes.values()].find((held) => held.scope.origin === openerOrigin && isAddressOf(url, held.scope.scheme))?.scope
      if (scope !== undefined) join(scope.token, tab)
    },
    navigated (tab, url) {
      const scope = byToken(tabs.get(tab))?.scope
      if (scope === undefined || url.startsWith('about:')) return
      const host = hostOfUrl(url)
      if (host === undefined || !isHostOf(host, scope.scheme)) leave(tab)
    },
    gone: leave,
    endSite: (origin) => { end((scope) => scope.origin === origin) },
    endDeclaration: (origin, declarationId) => { end((scope) => scope.origin === origin && scope.declarationId === declarationId) },
    endAll: () => { end(() => true) },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
