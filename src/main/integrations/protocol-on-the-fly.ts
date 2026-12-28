// A site's protocol integration, run on the fly for the pages the site opens. Three parts, none of them Electron's: the door the router reads
// (`withProtocolScopes`), the sheet and the steps behind a link a page of the site clicks (`createProtocolOffer`), and the end of a scope with
// the choices it stands on. The trust a row is held to is the registry's: nothing here looks at who offers a row. Rationale: README.md.

import { integrationPrincipal, parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { PROTOCOL_CODE } from '../../integrations/dependency-graph.js'
import type { ProtocolScopes } from '../../integrations/protocol-scopes.js'
import { ADD_TO_BROWSER_FRAGMENT } from '../../protocols/verifier-host/protocol.js'
import type { ProtocolIntegration } from '../../contracts/index.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { reachesNode } from './declared-sockets.js'
import type { OnTheFly, OnTheFlyOffer } from './on-the-fly.js'

const PROTOCOL_MODULE = moduleCodeOf(PROTOCOL_CODE)
const VERIFIER: Principal = 'internal:verifier'
const CANCEL = 0
const OPEN = 1
/** Said when the store refused a choice without saying why. */
const NOT_KEPT = 'Orivon could not keep this choice.'

/**
 * `inner`, with the scopes ended wherever the choices they stand on end, and with the one door a scope's host answers through. The verifier asks the
 * row of a scheme by naming its provider, after main checked the scope's token (`protocolProviderOf`), so for that one caller and code the live
 * scopes' providers are listed and "a browser-wide provider answers it" does not apply: every protocol row is one, and each answers its own scheme only.
 */
export function withProtocolScopes (inner: OnTheFly, scopes: ProtocolScopes, isInstalled: (principal: Principal) => boolean): OnTheFly {
  return {
    ...inner,
    providersFor (moduleCode, caller, wide) {
      if (caller !== VERIFIER || moduleCode !== PROTOCOL_MODULE) return inner.providersFor(moduleCode, caller, wide)
      return scopes.live().flatMap((scope) => {
        const principal = integrationPrincipal(scope.origin, scope.declarationId)
        return inner.providersFor(moduleCode, scope.origin, () => false).filter((provider) => provider.id === principal)
      })
    },
    async forget (origin) {
      scopes.endSite(origin)
      await inner.forget(origin)
    },
    forgetChoice (principal) {
      const parsed = parsePrincipal(principal)
      if (parsed?.kind === 'integration') scopes.endDeclaration(parsed.origin, parsed.declarationId)
      inner.forgetChoice(principal)
    },
    async forgetAll () {
      scopes.endAll()
      await inner.forgetAll()
    },
    async endAll () {
      scopes.endAll()
      await inner.endAll()
    },
    async reconcile () {
      await inner.reconcile()
      // An integration the person added answers for the whole browser: the site's own copy, and the scope that stood on it, are over.
      for (const scope of scopes.live()) {
        const principal = integrationPrincipal(scope.origin, scope.declarationId)
        if (principal !== null && isInstalled(principal)) scopes.endDeclaration(scope.origin, scope.declarationId)
      }
    }
  }
}

/** What an offer says of a protocol declaration: the schemes, the words and names rule of each, and whether it reaches a program on this computer (`reachesNode`), read from the declaration alone. */
export function protocolSummaryOf (declaration: ProtocolIntegration): NonNullable<OnTheFlyOffer['protocol']> {
  return {
    schemes: declaration.schemes,
    ...(declaration.followsNames === undefined ? {} : { followsNames: declaration.followsNames }),
    ...(declaration.loadingScreen === undefined ? {} : { loadingScreen: declaration.loadingScreen }),
    ...(reachesNode(declaration) ? { reachesNode: true as const } : {})
  }
}

/** The sheet a page's link to a scheme no row claims raises, when its site offers one for the pages it opens. */
export function protocolOfferQuestion (scheme: string, offer: OnTheFlyOffer, origin: string): QuestionSpec {
  const site = formatOriginForDisplay(origin)
  return {
    kind: 'consent',
    message: `Open ${scheme}:// addresses with ${offer.name} from ${site}?`,
    detail: `Only for pages opened from ${site}, while it is open.`,
    origin: site,
    ...(offer.level === undefined ? {} : { badge: { level: offer.level } }),
    buttons: ['Cancel', 'Open'],
    cancelId: CANCEL,
    guarded: [OPEN],
    focus: 'dialog'
  }
}

/** The scheme of an address on a page of the Add to browser link (`https://<name>.<scheme>.orivon/#...`), or undefined for any other address. */
export function addToBrowserScheme (url: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  const labels = parsed.hostname.split('.')
  const scheme = labels.at(-2)
  if (parsed.protocol !== 'https:' || parsed.hash !== `#${ADD_TO_BROWSER_FRAGMENT}` || labels.at(-1) !== 'orivon' || labels.length > 3 || scheme === undefined) return undefined
  return scheme
}

/** What decides whether a press of Add to browser is the person's, and for which site. */
export interface AddToBrowserFacts {
  readonly scopes: Pick<ProtocolScopes, 'claimOf' | 'scopeOfTab'>
  /** Whether an installed or built-in integration serves `scheme`: its pages can name the fragment as any page can. */
  readonly servedByRow: (scheme: string) => boolean
  /** The person clicked or pressed a key in the tab just now and has not spent that input: a script that sets the fragment never gives it. */
  readonly personInput: boolean
}

/**
 * The scope the press of Add to browser in tab `tabId` is for, or undefined when it is not a press to act on: made with no click or key of the
 * person's, in a tab inside a scope (which has pages of its own), or for a scheme an installed or built-in integration serves, or for a scheme no
 * scope serves any more.
 */
export function scopeToAdd (scheme: string, tabId: number, facts: AddToBrowserFacts): ReturnType<ProtocolScopes['claimOf']> {
  if (!facts.personInput || facts.servedByRow(scheme)) return undefined
  const scope = facts.scopes.claimOf(scheme)
  return scope === undefined || facts.scopes.scopeOfTab(tabId) !== undefined ? undefined : scope
}

/** The tab a link was clicked in, and the site of its page. */
export interface OfferFrom<T> {
  readonly tab: T
  readonly origin: string
}

export interface ProtocolOfferDeps<T extends { readonly id: number }> {
  readonly onTheFly: () => Pick<OnTheFly, 'offersFor' | 'choose' | 'chosen'> | undefined
  readonly scopes: ProtocolScopes
  /** Puts the sheet in the tab. */
  readonly ask: (tab: T, spec: QuestionSpec) => Promise<QuestionResult>
  /** Opens `url` in a new tab in front, beside `from`; undefined when none opened. */
  readonly open: (url: string, from: T) => { readonly id: number } | undefined
  /** The address the browser serves `url` at, once the scheme is claimed. */
  readonly servedUrl: (url: string) => string | undefined
  /** Calls `end` when the last page of `origin` closes. */
  readonly endsWith: (origin: string, end: () => void) => void
  /** Tells the person something the sheet cannot. */
  readonly tell: (title: string, message: string) => void
}

export interface ProtocolOffer<T> {
  /** A page of `from.origin` followed a link to `url`, an address of `scheme` no row serves: true when the site's own integration took it (and so did the person's answer), false when the site offers none. */
  offer: (scheme: string, url: string, from: OfferFrom<T>) => Promise<boolean>
  /** A page of `from.origin` followed a link to `url` while its site's scope serves the scheme: opened beside, in the scope, so the site's own tab never leaves it. False when no scope of the site serves it. */
  openScoped: (url: string, from: OfferFrom<T> & { readonly admit?: () => ((opened: unknown) => void) | undefined }) => boolean
}

export function createProtocolOffer<T extends { readonly id: number }> (deps: ProtocolOfferDeps<T>): ProtocolOffer<T> {
  /** Opens the served address of `url` beside `from.tab`, in the scope `token` names; the scope ends if no tab opened. */
  function openIn (token: string, url: string, from: OfferFrom<T>, made: (opened: unknown) => void = () => {}): boolean {
    const opened = deps.open(deps.servedUrl(url) ?? url, from.tab)
    // The tab joins in the turn it was made in, before it asks its first address.
    if (opened !== undefined) made(opened)
    if (opened === undefined || !deps.scopes.join(token, opened.id)) return false
    return true
  }

  return {
    openScoped (url, from) {
      const scope = deps.scopes.forAddress(from.origin, url)
      if (scope === undefined || deps.scopes.scopeOfTab(from.tab.id) !== undefined) return false
      const made = from.admit === undefined ? () => {} : from.admit()
      // Refused, the address is still the scope's: the site's own tab never loads it.
      if (made !== undefined) openIn(scope.token, url, from, made)
      return true
    },

    async offer (scheme, url, from) {
      const service = deps.onTheFly()
      if (service === undefined) return false
      const offered = (await service.offersFor(from.origin, PROTOCOL_CODE)).find((candidate) => candidate.protocol?.schemes.includes(scheme))
      const protocol = offered?.protocol
      if (offered === undefined || protocol === undefined) return false
      const held = deps.scopes.claimOf(scheme)
      if (held !== undefined && (held.origin !== from.origin || held.declarationId !== offered.declarationId)) {
        deps.tell(`${scheme}:// is in use`, `${held.site} serves ${scheme}:// addresses for its own pages now, so ${formatOriginForDisplay(from.origin)} cannot until it is closed.`)
        return true
      }
      if (!service.chosen(from.origin, offered.declarationId, offered.declarationHash)) {
        const answer = await deps.ask(from.tab, protocolOfferQuestion(scheme, offered, from.origin))
        if (answer.clicked !== true || answer.response !== OPEN) return true
        let why: string | undefined
        if (!service.choose(from.origin, offered, (said) => { why = said })) {
          deps.tell(`${offered.name} was not chosen`, `${why ?? NOT_KEPT} The site's own integration will not run.`)
          return true
        }
      }
      // The scope opens with the tab the link was clicked in, so the scheme is claimed and its address can be served; the tab that loads it takes its place.
      const scope = deps.scopes.open({
        origin: from.origin,
        declarationId: offered.declarationId,
        name: offered.name,
        scheme,
        followsNames: protocol.followsNames === true,
        ...(protocol.loadingScreen === undefined ? {} : { loadingScreen: protocol.loadingScreen }),
        ...(protocol.reachesNode === true ? { reachesNode: true as const } : {}),
        site: formatOriginForDisplay(from.origin)
      }, from.tab.id)
      if (scope === undefined) return true
      const opened = openIn(scope.token, url, from)
      deps.scopes.gone(from.tab.id)
      if (opened) deps.endsWith(from.origin, () => { deps.scopes.endSite(from.origin) })
      else deps.tell(`${scheme}:// did not open`, `${offered.name} serves ${scheme}:// addresses, but this one could not be opened.`)
      return true
    }
  }
}
