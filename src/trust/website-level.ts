// The Website level of the canonical Web3 scores page, as far as this
// browser can observe it: Level 1 or Level 2. Level 3 and above are judged,
// and only a Web3 Score provider may give them (`score-provider.ts`); a
// developer-only override (`../main/dev/score-levels.ts`) can stand in for
// one, for previewing the UI. `displayedLevel` below is the one place
// "observed, judged or overridden" is decided -- every caller shows that, and
// names the provider or the override, never claiming either as observed
// (ADR-0006).

import type { DdocVerdict } from './ddoc.js'

export type ObservedLevel = 1 | 2

/** The full canonical scale -- what a shield, a panel row or a dialog may
 * ever DISPLAY. `ObservedLevel` stays narrower on purpose: nothing in this
 * file can compute a 3 or a 4, so a caller that skips `displayedLevel` and
 * reads `WebsiteLevel.level` directly can never claim one either. */
export type ScoreLevel = ObservedLevel | 3 | 4

export function isScoreLevel (level: number): level is ScoreLevel {
  return level === 1 || level === 2 || level === 3 || level === 4
}

/** The most a page's source lends it: the source's own level. `rated` is false for a source nobody has judged, which lends no more than `UNRATED_SOURCE_LEVEL`. */
export interface SourceCap {
  readonly level: ScoreLevel
  /** The source, by the name the person reads it under. */
  readonly source: string
  readonly rated: boolean
  /** Who rated it, when someone did. */
  readonly by?: string
  /** The first Web3 Score provider is still being asked how well the source is rated: the cap is `UNRATED_SOURCE_LEVEL` for now and asking again soon may lift it. Only set with `rated` false. */
  readonly pending?: boolean
  /** `source` names several integrations that hold the page at the same level, so the sentences about it are in the plural. */
  readonly plural?: true
}

/** The level a source nobody has judged lends: what Orivon observes of a page, and no judged Level 3 or 4. */
export const UNRATED_SOURCE_LEVEL: ScoreLevel = 2

/** Whether the source's level is below what a page can reach, so the cap lowers some page: a source rated Level 4 lends a page its whole level and caps nothing. */
export const sourceCapBinds = (cap: SourceCap): boolean => cap.level < 4

/** Whether the cap is below what an unrated source lends and no rating stands behind it: the name resolver that chose the page's record could not be checked, so it is not a matter of what a provider rated. */
const capOfUncheckedResolver = (cap: SourceCap): boolean => !cap.rated && cap.pending !== true && cap.level < UNRATED_SOURCE_LEVEL

/** The sentence that says why a page shows less than its own level. */
export function sourceCapNote (cap: SourceCap): string {
  const be = cap.plural === true ? 'are' : 'is'
  if (cap.pending === true) return `Level ${String(cap.level)} for now: still asking the Web3 Score provider how well ${cap.source}, which loaded this page, ${be} rated.`
  if (capOfUncheckedResolver(cap)) return `Capped at Level ${String(cap.level)}: the name resolver that chose this page's record could not be checked.`
  const rating = cap.rated ? `rated Level ${String(cap.level)}` : 'not rated by any Web3 Score provider'
  return `Capped at Level ${String(cap.level)}: loaded through ${cap.source}, which ${be} ${rating}.`
}

/**
 * The sentence that names the integrations that sent a page's name to the address of the server it came from: one when only one could have, and every one that could
 * when the answer does not say which.
 */
export function answeredByNote (names: readonly string[], secure: boolean): string {
  const who = names.length === 1 ? (names[0] ?? '') : `one of ${names.join(', ')}`
  const checked = secure ? "so the site's own certificate was checked" : 'over plain http, which nothing checks'
  return `This site's name was answered with the address of its server by ${who}, not by the internet's DNS. Orivon connected to that address with the name kept, ${checked}.`
}

/** The sentence that names the name resolver that chose the record a page's files were loaded from: the page rests on it as much as on the source that served the files. */
export function resolvedByNote (name: string): string {
  return `This site's name was resolved by ${name}, which chose the record its files were loaded from. A page shows no more trust than the name resolver and the source behind it are rated at.`
}

/** What the Web3 Score providers say of the source that loaded a page, whether or not it lowers that page: the evidence beside the level, never part of it. */
export function sourceRatingLine (cap: SourceCap): string {
  const [be, serves, lowers] = cap.plural === true ? ['are', 'they serve', 'they lower'] : ['is', 'it serves', 'it lowers']
  if (cap.pending === true) return `Still asking the Web3 Score provider how well ${cap.source} ${be} rated.`
  if (capOfUncheckedResolver(cap)) return `The name resolver that chose this page's record could not be checked, so a page shows at most Level ${String(cap.level)}.`
  if (!cap.rated) return `${cap.source} ${be} not rated by any Web3 Score provider, so a page ${serves} shows at most Level ${String(cap.level)}.`
  const by = cap.by === undefined ? '' : ` by ${cap.by}`
  return cap.level >= 4 ? `${cap.source} ${be} rated Level 4${by}, so ${lowers} no page ${serves}.` : `${cap.source} ${be} rated Level ${String(cap.level)}${by}, so a page ${serves} shows at most Level ${String(cap.level)}.`
}

/** The level to show: the override when one exists, then a provider's judged
 * Level 3 or 4, then what this browser observed, and never more than the source
 * that loaded the page lends (`sourceCap`: the page shows no more trust than its
 * source has). A judged level counts only
 * over Level 2: it describes the files an identifier names, and only DDOC
 * shows those are the files served. Levels 1 and 2 are observed, so a judged
 * 1 or 2 only says 3 and 4 are not met. Grant warnings read only the
 * developer override, never this, so a provider cannot silence one (ADR-0054). */
export function displayedLevel (observed: ObservedLevel, override: ScoreLevel | undefined, judged?: number, sourceCap?: SourceCap): ScoreLevel {
  if (override !== undefined) return override
  const shown = observed === 2 && judged !== undefined && judged >= 3 && isScoreLevel(judged) ? judged : observed
  return sourceCap === undefined ? shown : Math.min(shown, sourceCap.level) as ScoreLevel
}

/** What a `.eth` site's content is known by: a CID (`cid`), a DDOC hash tree (`tree`, the bundle hash), the identity a source reported (`identity`) or only a web server (`server`). */
export type ContentEvidence = CidEvidence | TreeEvidence | IdentityEvidence | ServerEvidence | ServedEvidence

/** A `.eth` site's content, as the verifier served it now or as an installed app's pin recorded it. */
export interface CidEvidence {
  readonly source: 'live' | 'pinned'
  /** The content id of what was checked: the content's own hash. For an address that follows content to versions of its own (`followed`), the version the reader found when the evidence is live, and the address's own id when it is a pin's: the version a pin records is the reader's word at the install and is not tied to the files the pin kept, so a pinned page is known by the hash of its bundle. */
  readonly cid: string
  /** Whether every pointer from the name to the CID was proven: false through a DNSLink, or when a node or name resolver that did not prove its answer said where the name points. */
  readonly pointersVerified: boolean
  /** The Ethereum node or installed name resolver, by the name the person sees, that said where the name points without proving it. */
  readonly unprovenBy?: string
  /** The installed name resolver, by the name the person sees, that said it proved where the name points: its word, and the level shown beside what it served is what judges it. */
  readonly provenBy?: string
  /** A file of a live page that failed its check from every source. */
  readonly failedResource?: string
  /** The installed reader, by the name the person sees, whose word is the CID a key the name points to names: the key's own record was not checked here, so the pointers are not verified. */
  readonly keyedBy?: string
  /**
   * `cid` is the id of an address whose content moves (a feed's), not a hash of content: no provider is asked about it, since the address stays the same through every update. A pin's followed content is known
   * by the hash of the bundle it kept (`websiteLevel`'s `bundleHash`); a live read whose version is no content id is known by nothing a provider could be asked about. Absent: `cid` is the content's own hash.
   */
  readonly followed?: true
}

/** What a source that is neither IPFS, Swarm nor DDOC checked its bytes against: `<type>:<value>`, which the record type allows (`arw:`, `btmh:`, `btih:`); a reader's `cid:` that nothing marked verified stays here, unfiled. */
export interface IdentityEvidence {
  readonly source: 'live'
  readonly identity: string
  readonly pointersVerified: boolean
  readonly unprovenBy?: string
  readonly provenBy?: string
  readonly failedResource?: string
  /** `identity` names an address whose content moves (a feed's) and the source followed it to a version of its own: nothing that stays the same through every update is a hash of content, so no provider is asked about it. */
  readonly followed?: true
}

/** Files checked against the hash tree the name's DDOC record names, whatever source sent them. */
export interface TreeEvidence {
  readonly source: 'live'
  /** The bundle hash of the tree. */
  readonly tree: string
  /** Whether the record naming the tree was proven: false when it came from DNS, or from a node or name resolver that did not prove its answer. */
  readonly pointersVerified: boolean
  /** The Ethereum node or installed name resolver, by the name the person sees, that said what the name records without proving it. */
  readonly unprovenBy?: string
  readonly provenBy?: string
  readonly failedResource?: string
}

/** A web server that vouches for its own files and nothing else does. */
export interface ServerEvidence {
  readonly source: 'live'
  /** The server's host, as the name's record gives it. */
  readonly server: string
  /** Whether the files came over HTTPS: false is plain HTTP, which anyone on the path can change. */
  readonly protected: boolean
}

/**
 * A page an integration served for an address of a scheme it claims (`<scheme>://<name>`): no hash covers its bytes, so Orivon observes Level 2 for the
 * answers' shape and bounds, and the page is known by its address. What vouches for the bytes is the integration, which a Web3 Score provider judges.
 */
export interface ServedEvidence {
  readonly source: 'live'
  /** `<scheme>://<name>`, the name in the integration's own spelling. */
  readonly address: string
  /** The integration that served it, by the name the person reads it under. */
  readonly integration: string
  /** What the integration said one load of the page reads (a block, a version, a root), when it said. */
  readonly identity?: string
  /** A file of the page the browser refused as failing its check, whatever the integration said of the rest: the page is shown no higher than Level 1. */
  readonly failedResource?: string
}

/** Whether the evidence names the content outright, by a CID or a hash tree, so that it is the same files wherever they are served from. */
export function isContentAddressed (content: ContentEvidence | undefined): boolean {
  return content !== undefined && !('server' in content) && !('address' in content)
}

/**
 * What a provider files a page under: a CID or a bundle hash, or the identity a data source reports for
 * content that is neither (an Arweave transaction `arw`, a torrent's SHA-256 multihash `btmh` or its older
 * SHA-1 info-hash `btih`, or the pointer of an EthFS file `ethfs`).
 */
export type AssessableKind = 'cid' | 'bundle-hash' | 'arw' | 'btmh' | 'btih' | 'ethfs' | 'address'

export interface Assessable {
  readonly kind: AssessableKind
  readonly value: string
}

export interface WebsiteLevel {
  readonly level: ObservedLevel
  /** Why this level, in one sentence a person can read. */
  readonly because: string
  /** What a Web3 Score provider would assess: the CID of IPFS content, a hash-pinned app's bundle hash, or another source's identity. Always the hash of the content, never of an address that stays the same while its content moves. */
  readonly assessable: Assessable | undefined
}

/** Level 1, for a page one of whose files failed its check: whoever read the page, and however it is known. */
const failedCheckLevel = (resource: string): { level: ObservedLevel, because: string } =>
  ({ level: 1, because: `A file of this site failed its check from every source and was not shown (${resource}). Someone may be tampering with it.` })

function contentLevel (content: CidEvidence | TreeEvidence | IdentityEvidence): { level: ObservedLevel, because: string } {
  if (content.failedResource !== undefined) return failedCheckLevel(content.failedResource)
  const checked = content.source === 'live' ? 'Every file shown was checked' : 'Every file was checked, when it was kept offline,'
  if (content.unprovenBy !== undefined) {
    const node = content.unprovenBy
    const target = 'tree' in content ? "the hash tree its name's DDOC record names" : 'the content this name points to'
    return { level: 2, because: `${checked} against ${target}, as ${node} said it. ${node} cannot prove its answers, which the Delivery level below shows unproven.` }
  }
  if ('keyedBy' in content && content.keyedBy !== undefined) {
    return { level: 2, because: `${checked} against the content ${content.keyedBy} said the key this name points to names. Nothing here checked that key's own record, which the Delivery level below shows unproven.` }
  }
  if (content.provenBy !== undefined) {
    const resolver = content.provenBy
    const target = 'tree' in content ? "the hash tree its name's DDOC record names" : 'the content this name points to'
    return { level: 2, because: `${checked} against ${target}, as ${resolver} said it, and ${resolver} says it proved the name.` }
  }
  if ('tree' in content) {
    return content.pointersVerified
      ? { level: 2, because: `${checked} against the hash tree its name's DDOC record names on Ethereum.` }
      : { level: 2, because: `${checked} against the hash tree its name's DDOC record names. That record is ordinary DNS, which the Delivery level below shows unproven.` }
  }
  return content.pointersVerified
    ? { level: 2, because: `${checked} against the content this name points to on Ethereum.` }
    : { level: 2, because: `${checked} against the content a DNSLink record names. That record is ordinary DNS, which the Delivery level below shows unproven.` }
}

function serverLevel (content: ServerEvidence): { level: ObservedLevel, because: string } {
  const base = `This name points to a server (${content.server}), which can send anything and change it at any time; nothing ties its files to the name's owner.`
  return { level: 1, because: content.protected ? base : `${base} It is loaded over plain HTTP, so anyone on the network path could also change it.` }
}

function servedLevel (content: ServedEvidence): { level: ObservedLevel, because: string } {
  if (content.failedResource !== undefined) return failedCheckLevel(content.failedResource)
  return { level: 2, because: `${content.integration} served this page for ${content.address}. Orivon checked the shape and bounds of every answer and set the page's security headers; the bytes are the integration's word, so the Web3 Score of the integration is what vouches for them.` }
}

function hostedLevel (ddoc: DdocVerdict, servedFromPin: boolean): { level: ObservedLevel, because: string } {
  switch (ddoc.status) {
    case 'verified': return servedFromPin
      ? { level: 2, because: 'The files kept offline match the hash tree this site publishes, which is DDOC. The tree sits on the site\'s own host.' }
      : { level: 1, because: 'The files kept offline match the hash tree this site publishes, but this page was not served from them.' }
    case 'failed': return { level: 1, because: 'The files kept offline differ from the hash tree this site publishes. Someone may have altered them.' }
    case 'not-published': return { level: 1, because: 'This site publishes no hash tree, so nothing ties its files to what its owner published.' }
    case 'not-checked': return { level: 1, because: 'This site is not kept offline, so its files have not been checked against any hash tree.' }
    case 'local-dev': return { level: 2, because: 'This local origin serves a DDOC hash tree. It counts only because Orivon is running in developer mode.' }
  }
}

/**
 * Level 2 whenever DDOC holds, as the canonical page defines it: a site's
 * files match the hashes its owner published, whether IPFS content does so
 * by design or a site publishes its hash tree (`ADR-0029`). How well that
 * anchor is held, a name proven on Ethereum or a DNS record, is evidence
 * beside the level, never part of it.
 */
export function websiteLevel (content: ContentEvidence | undefined, ddoc: DdocVerdict, bundleHash: string | undefined, servedFromPin: boolean): WebsiteLevel {
  if (content === undefined) {
    return { ...hostedLevel(ddoc, servedFromPin), assessable: bundleHash !== undefined ? { kind: 'bundle-hash', value: bundleHash } : undefined }
  }
  if ('server' in content) return { ...serverLevel(content), assessable: undefined }
  if ('address' in content) return { ...servedLevel(content), assessable: { kind: 'address', value: content.address } }
  if ('identity' in content) return { ...contentLevel(content), assessable: content.followed === true ? undefined : assessableOf(content.identity) }
  if ('tree' in content) return { ...contentLevel(content), assessable: { kind: 'bundle-hash', value: content.tree } }
  return { ...contentLevel(content), assessable: assessableOfCid(content, bundleHash) }
}

/**
 * What a provider files a CID's evidence under: the CID, which is the content's own hash. Content an address followed to versions of its own (`CidEvidence.followed`) is filed under the hash of the bundle a pin kept, and
 * under nothing for any other, so that the score of one update is never read as the score of the next.
 */
function assessableOfCid (content: CidEvidence, bundleHash: string | undefined): Assessable | undefined {
  if (content.followed !== true) return { kind: 'cid', value: content.cid }
  return content.source === 'pinned' && bundleHash !== undefined ? { kind: 'bundle-hash', value: bundleHash } : undefined
}

const IDENTITY_KINDS: ReadonlySet<string> = new Set<AssessableKind>(['arw', 'btmh', 'btih', 'ethfs'])

/** What a provider files an identity a source reported under: its prefix and the rest; none for a prefix no provider takes, whatever a source says. A `cid:` is never taken from a report: the CID of a reader that hashed every block is `CidEvidence`, which the walk's mark and the reader's name make (`name-evidence.ts`). */
function assessableOf (identity: string): Assessable | undefined {
  const colon = identity.indexOf(':')
  const kind = identity.slice(0, colon)
  return colon > 0 && IDENTITY_KINDS.has(kind) ? { kind: kind as AssessableKind, value: identity.slice(colon + 1) } : undefined
}
