// Between the address a person reads and the URL a page is served at:
// `ipfs://<cid>/docs/` is served at `https://<cid>.ipfs.orivon/docs/`, and a
// `.eth` name is its own host, shown under the scheme of whatever served its
// page (`bzz://<name>`, `web3://<name>`), as its plain origin when that
// source names none, and as the bare name until a source has been tried. Pure
// string work over the descriptors and the schemes integrations claim while
// the browser runs, so the shell needs no protocol's code to route or show one.
// Rationale: README.md.

import { parse } from 'tldts'
import { ADDRESS_SUFFIX, SCHEME, namespacesOf } from './protocol.js'
import type { LoadingScreen, ProtocolDescriptor } from './protocol.js'
import { isFixedReservedScheme } from './reserved-names.js'
import { acceptedClaims, integrationLabel } from './scheme-claims.js'
import type { SchemeClaim } from './scheme-claims.js'
import type { Namespace } from './resolution/providers.js'
import { isDnsLabel } from './resolution/dns-name.js'
import { NAME_FORMS } from './name-forms.js'
import type { NameForms } from './name-forms.js'
import { NAME_ROUTER } from './name-router.js'
import type { NameDecision, NameRouter } from './name-router.js'

/**
 * What a name is learned as when the page it opens is not served under a scheme: a web server's, an address answer's or the engine's. The name is then
 * shown as its own `https` URL. No integration can claim this word (it is a scheme the browser keeps), so it never reads as one.
 */
export const PLAIN_ORIGIN = 'https'

/** Whether `scheme` may be what a name is shown under: the word a source's scheme is (one a protocol or an integration serves, so never one the browser keeps), or `PLAIN_ORIGIN`. */
export function isShownScheme (scheme: string): boolean {
  return scheme === PLAIN_ORIGIN || (SCHEME.test(scheme) && !isFixedReservedScheme(scheme))
}

/** A host the verifier serves, as the namespace it belongs to and the name within it. */
export interface ServedName {
  readonly namespace: Namespace
  readonly name: string
}

/**
 * What a name may hold when it is typed or linked, before its protocol
 * canonicalises it. No longer than a DNS name: a longer one can never become
 * a host, and a protocol's parser should never be handed an unbounded string.
 */
export const MAX_ADDRESS_NAME = 253
const ADDRESS_NAME = new RegExp(`^[A-Za-z0-9._~-]{1,${String(MAX_ADDRESS_NAME)}}$`)
/** The digits a claimed scheme's authority may end in after a colon (a chain, a port-like qualifier), kept as written for the integration's own `canonical`. */
export const MAX_QUALIFIER_DIGITS = 10
const QUALIFIED_ADDRESS_NAME = new RegExp(`^[A-Za-z0-9._~-]{1,${String(MAX_ADDRESS_NAME)}}:[0-9]{1,${String(MAX_QUALIFIER_DIGITS)}}$`)
const ADDRESS = /^([A-Za-z][A-Za-z0-9]*):\/\/([^/?#\s]+)([/?#].*)?$/
/** The start of address text a person reads that names its site: a scheme and its authority, or a bare name of at least two labels. A name written with a sign is read by its form. */
const SHOWN_SITE = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/?#]+|[^\s/?#:.]+(?:\.[^\s/?#:.]+)+)/i

/**
 * A name as one host label, the way IPFS subdomain gateways inline a DNSLink
 * name: each `-` doubled, each `.` made a `-`. Undefined when the result is
 * not a DNS label, too long or not lowercase; when it starts `xn--`, which
 * Chromium parses as punycode and refuses; and when it does not decode back
 * to `name`, since `a.-b` and `a-.b` would otherwise share one origin.
 */
export function labelFor (name: string): string | undefined {
  const label = name.replace(/-/g, '--').replace(/\./g, '-')
  return isDnsLabel(label) && !label.startsWith('xn--') && nameFromLabel(label) === name ? label : undefined
}

/** labelFor, reversed. The alternation matches `--` before `-`, so a doubled hyphen is never read as two dots. */
function nameFromLabel (label: string): string {
  return label.replace(/--|-/g, (hyphens) => hyphens === '--' ? '-' : '.')
}

/** A trailing dot is kept, as an empty last label, so `vitalik.eth.` is no served name: the front refuses that spelling. */
function hostLabels (host: string): string[] {
  return host.toLowerCase().split('.')
}

/** Whether `host` sits under a top-level domain the internet's own name system delegates (ICANN's list, which holds `io` and so every private suffix under it). */
function isInternetName (host: string): boolean {
  return parse(host).isIcann === true
}

/** What a name shows while it loads when its protocol words no screen (a namespace an installed integration brought): the steps under it say the rest. */
const GENERIC_SCREEN: LoadingScreen = Object.freeze({ title: 'Loading' })

export class ProtocolAddresses {
  /** The schemes the descriptors serve. */
  private readonly schemes: ReadonlySet<string>
  private readonly namelessSchemes: ReadonlySet<string>
  /** The top-level domains the protocols serve (`eth`): names there are shown and worded as a name the protocol serves whatever path the table gives them. Every other served name is the table's. */
  private readonly topLevelDomains: ReadonlySet<string>
  private readonly claimListeners = new Set<() => void>()
  private readonly loadingScreens: ReadonlyMap<Namespace, LoadingScreen>
  private learnedScheme: (name: string) => string | undefined = () => undefined

  /** The table that says which path a host takes, and what the front decided for it, and the one of the names written with a sign: the browser's own unless a test brings its own. */
  constructor (
    protocols: readonly ProtocolDescriptor[],
    private readonly router: Pick<NameRouter, 'pathOf' | 'decisionOf' | 'answeredByAThirdParty' | 'decidedAsContent'> = NAME_ROUTER,
    private readonly forms: Pick<NameForms, 'writtenOf'> = NAME_FORMS
  ) {
    this.schemes = new Set(protocols.flatMap((p) => p.schemes))
    this.namelessSchemes = new Set(protocols.filter((p) => p.followsNames === false).flatMap((p) => p.schemes))
    this.topLevelDomains = new Set(protocols.flatMap((p) => p.topLevelDomains))
    const loadingScreens = new Map<Namespace, LoadingScreen>()
    for (const protocol of protocols) {
      if (protocol.loadingScreen === undefined) continue
      for (const namespace of namespacesOf(protocol)) loadingScreens.set(namespace, protocol.loadingScreen)
    }
    this.loadingScreens = loadingScreens
  }

  /** Calls `listener` after each `claimSchemes` that changed the claimed set, so what acts on the claimed schemes follows it at once. Returns how to stop. */
  onClaimsChanged (listener: () => void): () => void {
    this.claimListeners.add(listener)
    return () => { this.claimListeners.delete(listener) }
  }

  /**
   * Sets where a top-level-domain name's scheme is learned from: what was last reported for it, the scheme of the source tried for its records
   * or `PLAIN_ORIGIN` when that source names none. Undefined while no source was tried, and an answer that is no scheme word is ignored, as is any for an address.
   */
  learnSchemes (lookup: (name: string) => string | undefined): void {
    this.learnedScheme = lookup
  }

  /** The scheme learned for a top-level-domain name, if one is known: a scheme word, or `PLAIN_ORIGIN`. */
  private learnedSchemeOf (served: ServedName): string | undefined {
    if (served.namespace.endsWith(':')) return undefined
    const learned = this.learnedScheme(served.name)
    return learned !== undefined && isShownScheme(learned) ? learned : undefined
  }

  /** Whether `scheme`, lowercase and without its colon, is a protocol's address scheme: a descriptor's or one an integration claims. */
  servesScheme (scheme: string): boolean {
    return this.schemes.has(scheme) || this.claimedBy.has(scheme)
  }

  /**
   * Whether `host`, in any spelling the name router reads (a trailing dot, an empty label, another script's full stop, another case), is on the integration path:
   * the name resolvers the person put above the engine decide it, not Chromium. The one live check: every reader that must follow a resolver installed, moved or
   * switched while the browser runs asks it, with no restart.
   */
  onIntegrationPath (host: string): boolean {
    return this.router.pathOf(host) === 'integration'
  }

  /**
   * Whether `host` is one the verifier serves on the host's own road: on the integration path, and not decided as an address (a server the chain gave) or by the engine
   * (Chromium's own networking) by the front there, which Orivon fetches as any other site and whose addresses the public-address checks judge. A host no front has decided yet
   * is the verifier's: the certificate check reads it so too (`certificateJudgeOf`).
   */
  servedByVerifier (host: string): boolean {
    if (!this.onIntegrationPath(host)) return false
    const decision = this.router.decisionOf(host, undefined)
    return decision !== 'address' && decision !== 'engine'
  }

  /**
   * Whether `host` is a name outside the internet's own that the table puts on the integration path (`.eth`, a namespace an installed resolver serves, `.orivon`): the one
   * test every key that must not move while a page, an app or a cookie is held asks. It reads no decision, so a front's answer appearing or expiring moves nothing, and no group of
   * `*` or of a delegated domain (`.com`) can make an ordinary site's origin one: only the person moving a resolver of the name's own domain above or below the engine changes it.
   */
  namesOfTheVerifier (host: string): boolean {
    return this.onIntegrationPath(host) && !isInternetName(host)
  }

  /**
   * Whether a request to `host` may carry what only the verifier is to read (the partition stamp, the tunnel's name, the person's choice of where the site loads from, the run's
   * own-read secret), given `decision`, what the front that carries the request recorded for the host (undefined when it recorded none):
   * - a host the front decided `content` is the verifier's;
   * - a host decided an address or `engine` is a third party's server: nothing of the verifier's reaches it;
   * - a host nobody has decided carries none, since a third party may yet answer it. A decision is renewed each time a request reads it, so a connection kept open for a page that goes on
   *   making requests keeps its decision.
   * Every other reader of "the verifier serves this host" is `servedByVerifier`, which treats a host nobody decided as the verifier's, since a front is about to decide it.
   */
  mayCarryVerifierMarks (host: string, decision: NameDecision | undefined): boolean {
    return decision === 'content' && this.onIntegrationPath(host)
  }

  /**
   * Whether the shell's own read of `host` may carry the run's own-read secret: a name of the verifier that a front, on some route, has decided `content` and that none has answered with an address
   * or for the engine, or an address under the suffix, which the chain answers with nothing but the verifier. The read is made by the shell with no page's session, so no one route's decision speaks
   * for it; a host nobody has decided yet carries none, since a third party may yet answer it and would be sent the secret.
   */
  mayCarryOwnRead (host: string): boolean {
    if (!this.namesOfTheVerifier(host) || this.router.answeredByAThirdParty(host)) return false
    return this.router.decidedAsContent(host) || hostLabels(host).at(-1) === ADDRESS_SUFFIX
  }

  /** `vitalik.eth` is `.eth`'s `vitalik.eth`; `<label>.ipfs.orivon` is `ipfs:`'s name for that label. */
  servedName (host: string): ServedName | undefined {
    const labels = hostLabels(host)
    if (labels.some((label) => label === '')) return undefined
    const [label, scheme, suffix] = labels
    if (labels.length === 3 && suffix === ADDRESS_SUFFIX && scheme !== undefined && this.servesScheme(scheme) && label !== undefined && isDnsLabel(label)) {
      return { namespace: `${scheme}:`, name: nameFromLabel(label) }
    }
    const tld = labels[labels.length - 1]
    if (labels.length < 2 || tld === undefined || tld === ADDRESS_SUFFIX) return undefined
    return this.topLevelDomains.has(tld) || this.router.pathOf(host) === 'integration' ? { namespace: `.${tld}`, name: labels.join('.') } : undefined
  }

  /**
   * A host under the address suffix (`<scheme>.orivon`, `<label>.<scheme>.orivon`) whose scheme no descriptor serves: the scheme, the
   * name a label host holds, and the claim when an integration serves the scheme now. Undefined for a host a descriptor serves and
   * for any host that is not a scheme's, so a caller can tell an address nothing answers from a host that is not an address at all.
   */
  integrationHost (host: string): { readonly scheme: string, readonly name?: string, readonly claim?: SchemeClaim } | undefined {
    const labels = hostLabels(host)
    const suffix = labels[labels.length - 1]
    const scheme = labels[labels.length - 2]
    if ((labels.length !== 2 && labels.length !== 3) || suffix !== ADDRESS_SUFFIX || scheme === undefined || !SCHEME.test(scheme) || this.schemes.has(scheme)) return undefined
    const claim = this.claimedBy.get(scheme)
    if (labels.length === 2) return { scheme, ...(claim === undefined ? {} : { claim }) }
    const label = labels[0]
    if (label === undefined || !isDnsLabel(label)) return undefined
    return { scheme, name: nameFromLabel(label), ...(claim === undefined ? {} : { claim }) }
  }

  /** The scheme whose endpoint `host` is (`ipfs.orivon` for `ipfs`): it only ever redirects to a canonical origin. */
  schemeEndpoint (host: string): string | undefined {
    const [scheme, suffix, ...rest] = hostLabels(host)
    return rest.length === 0 && suffix === ADDRESS_SUFFIX && scheme !== undefined && this.servesScheme(scheme) ? scheme : undefined
  }

  /** The origin a canonical name is served at, or undefined when the name cannot be one host label. */
  originFor (scheme: string, name: string): string | undefined {
    const label = this.servesScheme(scheme) ? labelFor(name) : undefined
    return label === undefined ? undefined : `https://${label}.${scheme}.${ADDRESS_SUFFIX}`
  }

  /**
   * `vitalik.eth` is a top-level-domain name's own origin; undefined for any other name. A name with a colon (`name.eth:1`, an integration's
   * chain number) is none: written into a URL, the number would be a port.
   */
  nameOrigin (name: string): string | undefined {
    const served = name.includes(':') ? undefined : this.servedName(name)
    return served?.namespace.startsWith('.') === true ? `https://${served.name}` : undefined
  }

  /**
   * A typed or linked `ipfs://<name>/<path>`, as the URL to load: a
   * top-level-domain name's own origin, or else the scheme's endpoint, which
   * redirects to the origin of the name's canonical spelling. Undefined for
   * any input that is not a registered scheme's address.
   */
  servedUrl (input: string): string | undefined {
    const match = ADDRESS.exec(input.trim())
    if (match === null) return undefined
    const [, written = '', name = '', rest = ''] = match
    const scheme = written.toLowerCase()
    if (!this.servesScheme(scheme) || !this.writtenName(scheme, name)) return undefined
    const path = rest.startsWith('/') ? rest : `/${rest}`
    const origin = (this.followsNames(scheme) ? this.nameOrigin(name) : undefined) ?? `https://${scheme}.${ADDRESS_SUFFIX}/${name}`
    try {
      return new URL(`${origin}${path}`).toString()
    } catch {
      return undefined
    }
  }

  /** Whether `name` may follow `scheme://`: a name, and for a claimed scheme one that ends in a qualifier of digits as well. */
  private writtenName (scheme: string, name: string): boolean {
    return ADDRESS_NAME.test(name) || (this.claimedBy.has(scheme) && !this.schemes.has(scheme) && QUALIFIED_ADDRESS_NAME.test(name))
  }

  /** Whether a name under a top-level domain written after `scheme://` opens that name's own site. */
  private followsNames (scheme: string): boolean {
    const claim = this.claimedBy.get(scheme)
    return claim === undefined ? !this.namelessSchemes.has(scheme) : claim.followsNames
  }

  /** The words of the screen for a namespace: a descriptor's, or a claimed scheme's under the name of the integration that serves it. */
  private screenOf (namespace: Namespace): LoadingScreen | undefined {
    const claim = namespace.endsWith(':') ? this.claimedBy.get(namespace.slice(0, -1)) : undefined
    if (claim !== undefined) return { ...(claim.loadingScreen ?? GENERIC_SCREEN), by: integrationLabel(claim.by) }
    return this.loadingScreens.get(namespace)
  }

  /**
   * The URL a person reads: `https://<label>.ipfs.orivon/x` is `ipfs://<name>/x`. A name under a top-level domain is shown by what was learned for it:
   * under the scheme of the source tried for its records, as its own URL when that source names none, and as `<name>/<path>` (`<name>` for a bare root)
   * while no source was tried. A host that stands for a name written with a sign is shown as that name (`alice@place/x`), over http and https alike: text to read, never an
   * address to keep, since typing it searches. Any other URL comes back unchanged.
   */
  displayUrl (url: string): string {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return url
    }
    // Userinfo shown verbatim lets `https://accounts.google.com@evil.example/`
    // read, at a glance, as the first host -- stripped from what this returns
    // whatever else it does with the URL below. Only the display text changes:
    // nothing here touches the URL a tab actually navigates or reloads.
    if (parsed.username !== '' || parsed.password !== '') {
      parsed.username = ''
      parsed.password = ''
      url = parsed.href
    }
    const tail = `${parsed.search}${parsed.hash}`
    const written = this.writtenNameOf(parsed)
    if (written !== undefined) return parsed.pathname === '/' && tail === '' ? written : `${written}${parsed.pathname}${tail}`
    if (parsed.protocol !== 'https:' || parsed.port !== '') return url
    const served = this.servedName(parsed.hostname)
    if (served?.namespace.startsWith('.') === true) {
      const learned = this.learnedSchemeOf(served)
      if (learned === PLAIN_ORIGIN) return url
      if (learned === undefined) return parsed.pathname === '/' && tail === '' ? served.name : `${served.name}${parsed.pathname}${tail}`
      return `${learned}://${served.name}${parsed.pathname}${tail}`
    }
    return this.schemeAddressIn(parsed, served) ?? url
  }

  /** The name written with a sign that a parsed web address is shown as; undefined for any other, and for one with a port, which no such name has. */
  private writtenNameOf (parsed: URL): string | undefined {
    const written = (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.port === '' ? this.forms.writtenOf(parsed.hostname) : undefined
    return written === undefined ? undefined : written.before + written.name
  }

  /** `https://<label>.ipfs.orivon/x` and the endpoint form `https://ipfs.orivon/<name>/x` as `ipfs://<name>/x`: the part of `displayUrl` that is a scheme's own address. Undefined for any other URL, a top-level-domain name's included. */
  schemeAddressOf (url: string): string | undefined {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return undefined
    }
    if (parsed.protocol !== 'https:' || parsed.port !== '') return undefined
    return this.schemeAddressIn(parsed, this.servedName(parsed.hostname))
  }

  /** `schemeAddressOf` for a parsed https address with no port, whose host is `served`. */
  private schemeAddressIn (parsed: URL, served: ServedName | undefined): string | undefined {
    const tail = `${parsed.search}${parsed.hash}`
    if (served !== undefined) return served.namespace.endsWith(':') ? `${served.namespace.slice(0, -1)}://${served.name}${parsed.pathname}${tail}` : undefined
    const scheme = this.schemeEndpoint(parsed.hostname)
    const endpoint = /^\/([^/]+)(\/.*)?$/.exec(parsed.pathname)
    if (scheme === undefined || endpoint === null) return undefined
    const [, name = '', path = '/'] = endpoint
    return `${scheme}://${name}${path}${tail}`
  }

  /** The site `url` is shown as, without its path: `ipfs://<name>`, `https://<name>`, the bare name of a top-level-domain name nothing was learned for, or a name written with a sign. Lower case; undefined when the text names no site. */
  shownSite (url: string): string | undefined {
    const written = URL.canParse(url) ? this.writtenNameOf(new URL(url)) : undefined
    return written ?? SHOWN_SITE.exec(this.displayUrl(url))?.[0].toLowerCase()
  }

  /**
   * The screen to show while `url` loads: that of the protocol serving its
   * host, the scheme endpoint included since it redirects to the origin. A
   * top-level-domain name uses the screen of whatever serves the scheme
   * learned for it first (a protocol's, or the claiming integration's under its
   * name), so a name known to be on Swarm says so before it loads; else its own
   * protocol's, which names no network. A name served by a
   * protocol that words none gets a plain "Loading". Undefined for any other URL.
   */
  loadingScreenFor (url: string): LoadingScreen | undefined {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return undefined
    }
    if (parsed.protocol !== 'https:' || parsed.port !== '') return undefined
    const served = this.servedName(parsed.hostname)
    if (served !== undefined) {
      const learned = this.learnedSchemeOf(served)
      return (learned === undefined ? undefined : this.screenOf(`${learned}:`)) ?? this.screenOf(served.namespace) ?? GENERIC_SCREEN
    }
    const scheme = this.schemeEndpoint(parsed.hostname)
    return scheme === undefined || !/^\/[^/]/.test(parsed.pathname) ? undefined : this.screenOf(`${scheme}:`) ?? GENERIC_SCREEN
  }

  /** displayUrl, for an origin: `https://<label>.ipfs.orivon` is `ipfs://<name>`; a top-level-domain name is its learned scheme and name, its own origin, or the bare name; a host that stands for a name written with a sign is that name. */
  displayOrigin (origin: string): string {
    let parsed: URL
    try {
      parsed = new URL(origin)
    } catch {
      return origin
    }
    const written = this.writtenNameOf(parsed)
    if (written !== undefined) return written
    if (parsed.protocol !== 'https:' || parsed.port !== '') return origin
    const served = this.servedName(parsed.hostname)
    if (served === undefined) return origin
    if (served.namespace.endsWith(':')) return `${served.namespace.slice(0, -1)}://${served.name}`
    const learned = this.learnedSchemeOf(served)
    if (learned === PLAIN_ORIGIN) return origin
    return learned === undefined ? served.name : `${learned}://${served.name}`
  }

  // The schemes integrations claim while the browser runs: a block of its own, apart from the namespaces.

  /** The schemes integrations claim now, replaced at each `claimSchemes`: served as the descriptors' are, and never one of them. */
  private claimedBy: ReadonlyMap<string, SchemeClaim> = new Map()

  /**
   * Sets the address schemes integrations claim now and replaces the ones claimed before. A claim that is malformed, names a
   * scheme the browser or the internet keeps, or one a descriptor serves is left out and `dropped` says why: a descriptor's scheme is never
   * taken over. A claimed scheme is served, shown and worded as a descriptor's is, which is the only difference there is between them.
   * A change of the set also calls the listeners of `onClaimsChanged`.
   */
  claimSchemes (claims: readonly SchemeClaim[], dropped?: (why: string) => void): void {
    const next = acceptedClaims(claims, dropped, (scheme) => this.schemes.has(scheme))
    const changed = JSON.stringify(next) !== JSON.stringify(this.claimedSchemes())
    this.claimedBy = new Map(next.map((claim) => [claim.scheme, claim]))
    if (changed) for (const listener of [...this.claimListeners]) listener()
  }

  /** The schemes integrations claim now, in the order they were claimed. */
  claimedSchemes (): readonly SchemeClaim[] {
    return [...this.claimedBy.values()]
  }
}

/**
 * The browser's one address table: every reader in the main process, the loader and the renderer asks this instance, and the verifier's subsystem
 * and the claim feed fill it (`learnSchemes`, `claimSchemes`, `onClaimsChanged`). It is built with no descriptors, so the schemes and namespaces it
 * serves are the ones integrations claim while the browser runs. A reader never builds a table of its own: a second one holds none of those claims.
 */
export const ADDRESSES = new ProtocolAddresses([])
