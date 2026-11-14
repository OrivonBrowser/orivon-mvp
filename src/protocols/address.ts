// Between the address a person reads and the URL a page is served at:
// `ipfs://<cid>/docs/` is served at `https://<cid>.ipfs.orivon/docs/`, and a
// `.eth` name is its own host, shown under the scheme of where its content
// was found (`bzz://<name>`, `ipfs://<name>`) and as its plain origin until
// this install has learned that. Pure string work over the descriptors and the
// schemes integrations claim while the browser runs, so the shell needs no
// protocol's code to route or show one.
// Rationale: README.md.

import { ADDRESS_SUFFIX, SCHEME, namespacesOf } from './protocol.js'
import type { LoadingScreen, ProtocolDescriptor } from './protocol.js'
import { acceptedClaims, integrationLabel } from './scheme-claims.js'
import type { SchemeClaim } from './scheme-claims.js'
import type { Namespace } from './resolution/providers.js'
import { isDnsLabel } from './resolution/dns-name.js'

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
const ADDRESS = /^([A-Za-z][A-Za-z0-9]*):\/\/([^/?#\s]+)([/?#]\S*)?$/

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

/** A trailing dot is kept, as an empty last label: Chromium's `MAP *.eth` does not match `vitalik.eth.`, so that host never reaches the verifier. */
function hostLabels (host: string): string[] {
  return host.toLowerCase().split('.')
}

/** What a name shows while it loads when its protocol words no screen (a namespace an installed integration brought): the steps under it say the rest. */
const GENERIC_SCREEN: LoadingScreen = Object.freeze({ title: 'Loading' })

export class ProtocolAddresses {
  /** The schemes the descriptors serve. */
  private readonly schemes: ReadonlySet<string>
  private readonly namelessSchemes: ReadonlySet<string>
  /** The top-level domains the protocols serve, and then the ones `mapNamespaces` added: what Chromium sends here. */
  private topLevelDomains: ReadonlySet<string>
  /** The domains the protocols serve and nothing else: what a claim never takes. */
  private readonly served: ReadonlySet<string>
  private mapped: readonly string[] | undefined
  /** The domains installed resolvers claim now, replaced at each `claimNamespaces`. */
  private claimed: readonly string[] = []
  private readonly claimListeners = new Set<() => void>()
  private readonly loadingScreens: ReadonlyMap<Namespace, LoadingScreen>
  private learnedScheme: (name: string) => string | undefined = () => undefined

  constructor (protocols: readonly ProtocolDescriptor[]) {
    this.schemes = new Set(protocols.flatMap((p) => p.schemes))
    this.namelessSchemes = new Set(protocols.filter((p) => p.followsNames === false).flatMap((p) => p.schemes))
    this.topLevelDomains = new Set(protocols.flatMap((p) => p.topLevelDomains))
    this.served = this.topLevelDomains
    const loadingScreens = new Map<Namespace, LoadingScreen>()
    for (const protocol of protocols) {
      if (protocol.loadingScreen === undefined) continue
      for (const namespace of namespacesOf(protocol)) loadingScreens.set(namespace, protocol.loadingScreen)
    }
    this.loadingScreens = loadingScreens
  }

  /**
   * Adds the top-level domains Chromium is told to send here, from `installedNamesDescriptor`, once and before the resolver
   * rules are set: it reads them at launch and never again, so these are the names the verifier can be sent for the whole run.
   * Only its top-level domains are taken, never a scheme, and nothing a protocol already serves. A second call throws.
   * Pass undefined when nothing is mapped, so a later call is still refused.
   */
  mapNamespaces (installed: ProtocolDescriptor | undefined): void {
    if (this.mapped !== undefined) throw new Error('namespaces are mapped once, before the resolver rules are set')
    const fresh = (installed?.topLevelDomains ?? []).filter((domain) => !this.topLevelDomains.has(domain))
    this.mapped = fresh
    this.topLevelDomains = new Set([...this.topLevelDomains, ...fresh])
  }

  /** The namespaces `mapNamespaces` took (`.sol`), in the order they were given: what the verifier host is told, so both processes route the same names. */
  mappedNamespaces (): string[] {
    return (this.mapped ?? []).map((domain) => `.${domain}`)
  }

  /**
   * Sets the top-level domains installed name resolvers claim now, from `installedNamesDescriptor`, and replaces the ones
   * claimed before. Unlike `mapNamespaces` it may be called as often as the resolvers change, and it maps nothing: Chromium
   * sends a claimed name here only if it was mapped at launch, so one that was not (`pendingNamespaces`) is known only as
   * a name the verifier is to serve, for which `claimedByVerifier` holds. Only its top-level domains are taken, never a
   * scheme, and nothing a protocol already serves.
   *
   * It checks nothing else: a caller passes only namespaces that passed `routableResolverRow` or `isReservedNamespace`,
   * since a reserved one (`.com`) claimed here would hold every host under it to the run's certificate.
   */
  claimNamespaces (installed: ProtocolDescriptor | undefined): void {
    const next = (installed?.topLevelDomains ?? []).filter((domain) => !this.served.has(domain))
    const changed = next.length !== this.claimed.length || next.some((domain, index) => domain !== this.claimed[index])
    this.claimed = next
    if (changed) for (const listener of [...this.claimListeners]) listener()
  }

  /** Calls `listener` after each `claimNamespaces` that changed the claimed set, so what acts on `pendingNamespaces` follows it at once. Returns how to stop. */
  onClaimsChanged (listener: () => void): () => void {
    this.claimListeners.add(listener)
    return () => { this.claimListeners.delete(listener) }
  }

  /** The claimed namespaces (`.orv`) that were not mapped at launch, in the order they were claimed: they open after the next start. */
  pendingNamespaces (): string[] {
    const mapped = new Set(this.mapped ?? [])
    return this.claimed.filter((domain) => !mapped.has(domain)).map((domain) => `.${domain}`)
  }

  /**
   * Sets where a top-level-domain name's scheme is learned from: the scheme
   * of the protocol whose gatherer was last chosen for its records. An answer
   * no protocol serves is ignored, as is any for an address.
   */
  learnSchemes (lookup: (name: string) => string | undefined): void {
    this.learnedScheme = lookup
  }

  /** The scheme learned for a top-level-domain name, if one is known and a protocol serves it. */
  private learnedSchemeOf (served: ServedName): string | undefined {
    if (served.namespace.endsWith(':')) return undefined
    const learned = this.learnedScheme(served.name)
    // Only where a descriptor's content lives: a name is never shown under a scheme an integration serves.
    return learned !== undefined && this.schemes.has(learned) ? learned : undefined
  }

  /** The scheme a served name is shown with: its own for an address; for a top-level-domain name the one learned for it, and none before that, so it is never shown under a network it may not live on. */
  private shownScheme (served: ServedName): string | undefined {
    if (served.namespace.endsWith(':')) return served.namespace.slice(0, -1)
    return this.learnedSchemeOf(served)
  }

  /** Whether `scheme`, lowercase and without its colon, is a protocol's address scheme: a descriptor's or one an integration claims. */
  servesScheme (scheme: string): boolean {
    return this.schemes.has(scheme) || this.claimedBy.has(scheme)
  }

  /** Every host suffix Chromium must send to the verifier: each top-level domain, and the one every scheme shares. */
  routedSuffixes (): string[] {
    return [...this.topLevelDomains, ADDRESS_SUFFIX]
  }

  /** Whether Chromium sends `host` to the verifier: its last label is a mapped suffix. A claimed name that was not mapped is not routed, and no code that acts on a route may read it as one. */
  routesToVerifier (host: string): boolean {
    return this.endsIn(host, this.routedSuffixes())
  }

  /**
   * Whether `host` is one the verifier serves or is to serve: mapped, or under a namespace a resolver claims now, whether
   * or not Chromium sent it here. The certificate check accepts this run's certificate alone for such a host, no tunnel's
   * front carries it, the verifier host never fetches it, and the guard on every session cancels a request to one that
   * is only claimed (`pendingNamespaces`). One trailing dot is ignored (`vitalik.eth.` is `vitalik.eth`), unlike in `routesToVerifier`:
   * Chromium's rules do not map that spelling, so it reaches DNS, and an answer that is false here would let the system's
   * certificate through for a name that reads as the verifier's.
   */
  claimedByVerifier (host: string): boolean {
    return this.endsIn(host.endsWith('.') ? host.slice(0, -1) : host, [...this.routedSuffixes(), ...this.claimed])
  }

  private endsIn (host: string, suffixes: readonly string[]): boolean {
    const labels = hostLabels(host)
    const last = labels[labels.length - 1] ?? ''
    return labels.length >= 2 && labels.every((label) => label !== '') && suffixes.includes(last)
  }

  /**
   * Whether `host` is under a routed suffix in any spelling: with any number of trailing dots (`vitalik.eth.`), with an empty
   * label inside or right after the suffix (`a..eth`, `vitalik.eth..x`), the spellings the resolver rules refuse. The check for
   * refusing a name, where `routesToVerifier` is the precise one for serving it.
   */
  namesServedHost (host: string): boolean {
    return this.suffixUnder(host, this.routedSuffixes()) !== undefined
  }

  /**
   * Whether `host` is under a suffix the verifier serves or is to serve, in any spelling `namesServedHost` reads: a routed suffix,
   * or one an installed resolver claims now (`claimedByVerifier` holds for its names). The check for refusing a name that no
   * route may carry and no resolver may be asked about, for a claimed namespace Chromium was not told about as well as for a mapped one.
   */
  namesClaimedHost (host: string): boolean {
    return this.suffixUnder(host, [...this.routedSuffixes(), ...this.claimed]) !== undefined
  }

  /** The claimed namespace that was not mapped (`orv`, without its dot) which `host` is under, in any spelling `namesServedHost` reads; undefined for any other host, a mapped name included. */
  pendingSuffixOf (host: string): string | undefined {
    const mapped = new Set(this.routedSuffixes())
    return this.suffixUnder(host, this.claimed.filter((domain) => !mapped.has(domain)))
  }

  private suffixUnder (host: string, suffixes: readonly string[]): string | undefined {
    const lower = host.toLowerCase()
    const bare = lower.replace(/\.+$/, '')
    return suffixes.find((suffix) => bare.endsWith(`.${suffix}`) || lower.includes(`.${suffix}..`))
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
    if (labels.length >= 2 && tld !== undefined && this.topLevelDomains.has(tld)) return { namespace: `.${tld}`, name: labels.join('.') }
    return undefined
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

  /** `vitalik.eth` is a top-level-domain name's own origin; undefined for any other name. */
  nameOrigin (name: string): string | undefined {
    const served = this.servedName(name)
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

  /** The URL a person reads: `https://<label>.ipfs.orivon/x` is `ipfs://<name>/x`. Any other URL comes back unchanged. */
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
    if (parsed.protocol !== 'https:' || parsed.port !== '') return url
    const tail = `${parsed.search}${parsed.hash}`
    const served = this.servedName(parsed.hostname)
    const shown = served === undefined ? undefined : this.shownScheme(served)
    if (served !== undefined && shown !== undefined) return `${shown}://${served.name}${parsed.pathname}${tail}`
    const scheme = this.schemeEndpoint(parsed.hostname)
    const endpoint = /^\/([^/]+)(\/.*)?$/.exec(parsed.pathname)
    if (scheme === undefined || endpoint === null) return url
    const [, name = '', path = '/'] = endpoint
    return `${scheme}://${name}${path}${tail}`
  }

  /**
   * The screen to show while `url` loads: that of the protocol serving its
   * host, the scheme endpoint included since it redirects to the origin. A
   * top-level-domain name uses the screen of the protocol serving the scheme
   * learned for it first, so a name known to be on Swarm says so before it
   * loads; else its own protocol's, which names no network. A name served by a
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

  /** displayUrl, for an origin: `https://<label>.ipfs.orivon` is `ipfs://<name>`; a `.eth` origin whose network is not learned stays as it is. */
  displayOrigin (origin: string): string {
    let parsed: URL
    try {
      parsed = new URL(origin)
    } catch {
      return origin
    }
    if (parsed.protocol !== 'https:' || parsed.port !== '') return origin
    const served = this.servedName(parsed.hostname)
    const shown = served === undefined ? undefined : this.shownScheme(served)
    return served === undefined || shown === undefined ? origin : `${shown}://${served.name}`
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
