// The `capabilities` sub-tree of a manifest -- split out of ./manifest.ts
// (docs/development/code-guidelines.md Rule 2). Owns net/fs/id/protocols
// shape validation and the pattern grammars
// (host:port, port range, URI scheme, curve name) those fields are built
// from. Top-level manifest fields (id, name, version, entry) stay in
// manifest.ts -- this file is specifically the "per-capability read*
// functions" seam, not a general second half of the validator.
//
// Same stance as manifest.ts: THE INPUT IS ADVERSARIAL, every check REJECTS
// rather than repairs, and every rejection reason is developer-facing (see
// manifest.ts's header -- not repeated here).

import type {
  BindScopes,
  Capabilities,
  EmbedCapability,
  FsCapability,
  HttpsCapability,
  IdCapability,
  NetCapability,
  Pattern,
  TcpCapability,
  UdpCapability,
  WebCapability
} from '../../contracts/index.js'
import { MAX_HOST_LENGTH, MAX_PORT } from '../../broker/policy/canonical-host.js'
import { declarableConnectHostRejection, parsePattern as parseConnectPattern, type ConnectPatternKind } from '../../broker/policy/connect-patterns.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { webContextOriginRejection } from '../../broker/policy/web-context-origin.js'
import { readBare } from './bare.js'
import { readBrowserReads } from './browser-reads.js'
import { readDevices } from './devices.js'
import { readEmbed } from './embed.js'
import { readMedia } from './media.js'
import { readNative } from './native-capability.js'
import { readPresenceCapabilities } from './presence-capabilities.js'
import { UNSAFE_TEXT_CHARS, describeValue, extraKey, isAny, isRecord, optionalStringArray, reject } from './manifest.js'

// --- bounds ----------------------------------------------------------------
//
// AI-chosen, not specified anywhere in the spec -- flagged rather than
// silently assumed (CLAUDE.md Rule 1). MAX_PATTERNS matches connect.ts's own
// (private) MAX_PATTERNS by deliberate coincidence, not a shared constant:
// that one bounds patterns checked per connect() call, this one bounds
// patterns a manifest may declare.
const MAX_SCHEME_LENGTH = 32
const MAX_CURVE_LENGTH = 64
const MAX_PATTERNS = 256
const MAX_PROTOCOLS = 32
const MAX_CURVES = 8

/** capability-api.md's open item A9, point 1: privileged ports denied outright, at every tier. */
const MIN_UNPRIVILEGED_PORT = 1024

const CAPABILITIES_KEYS = ['net', 'fs', 'id', 'web', 'secrets', 'media', 'trust', 'fetch', 'integrations', 'install', 'devices', 'native', 'bare', 'protocols']
const NET_KEYS = ['tcp', 'udp', 'https', 'concurrentSockets']
const TCP_KEYS = ['connect', 'listen', 'router', 'askConnect']
const UDP_KEYS = ['bind', 'send']
const BIND_SCOPES_KEYS = ['local', 'network']
const HTTPS_KEYS = ['connect']
const FS_KEYS = ['quotaBytes']
const ID_CAPABILITY_KEYS = ['curves']
const WEB_CAPABILITY_KEYS = ['contexts', 'embed']

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*$/
const PORT_RANGE_PATTERN = /^([1-9][0-9]{0,4})(?:-([1-9][0-9]{0,4}))?$/

// --- pattern grammars --------------------------------------------------------

/**
 * Bare `lo-hi` or a single port, MAX_PORT-bounded, no leading zeros, no `"*"`.
 * `"*"` is handled by the caller with its own message -- it is a distinct
 * rejection reason (capability-api.md's open item A9, point 1), not a
 * parse failure.
 *
 * A THIRD implementation of this exact grammar, alongside the regex inside
 * connect-patterns.ts's exported `portMatches` and update.ts's PRIVATE
 * `parsePorts`/`parsePort`. Neither is reusable here without a signature
 * change this file cannot legally make (update.ts's version deliberately
 * accepts `"*"`, because it represents an ALREADY-GRANTED pattern set for a
 * coverage check -- the opposite of what a fresh manifest declaration must
 * accept -- and neither exposes the `{lo, hi}` shape this rejection message
 * needs). A known Rule-3 duplicate, not fixed here because doing so would
 * need a signature change to a file this one may not restructure alone.
 */
function parsePortRange (spec: string): { readonly lo: number, readonly hi: number } | null {
  const match = PORT_RANGE_PATTERN.exec(spec)
  if (match === null) return null
  const loText = match[1]
  if (loText === undefined) return null
  const lo = Number.parseInt(loText, 10)
  const hi = match[2] === undefined ? lo : Number.parseInt(match[2], 10)
  if (lo > MAX_PORT || hi > MAX_PORT || lo > hi) return null
  return { lo, hi }
}

/**
 * `tcp.listen.*` / `udp.bind.*`: capability-api.md's open item A9, point 1 --
 * declared range required, no privileged ports. Applied per scope by
 * `readBindScopes` below.
 */
function validatePortRangePattern (pattern: string, field: string): void {
  if (pattern === '*') {
    reject(`${field}: "*" is rejected -- a declared port range is required (capability-api.md's open item A9, point 1)`)
  }
  const range = parsePortRange(pattern)
  if (range === null) reject(`${field} is not a valid port or port range: ${describeValue(pattern)}`)
  if (range.lo < MIN_UNPRIVILEGED_PORT) {
    reject(
      `${field}: privileged ports below ${MIN_UNPRIVILEGED_PORT} are denied at every tier ` +
      `(capability-api.md's open item A9, point 1) -- lowest requested port is ${range.lo}`
    )
  }
}

/**
 * `tcp.connect` / `https.connect` / `udp.send`: host:port. A wildcard host
 * pairs with any port or port range for the first two and only as `"*:*"`
 * for `udp.send` (capability-api.md).
 *
 * connect-patterns.ts's parsePattern only SPLITS the string -- it does not
 * check that the port half is a real port or range, because at connect time
 * an unreadable port spec just matches nothing (fail closed) rather than
 * needing to be rejected up front. A manifest-time check can and should be
 * pickier: reusing parsePortRange (above) here, rather than accepting
 * anything parsePattern's split tolerates, is a STRICTER subset of what the
 * runtime already treats as valid, so it cannot reject a pattern the runtime
 * would otherwise honour.
 */
function validateConnectPattern (pattern: string, field: string, kind: ConnectPatternKind): void {
  // parseConnectPattern trims the WHOLE pattern before splitting, so leading
  // or trailing whitespace never survives into `parsed.host` -- but the
  // ORIGINAL string is what gets stored in the manifest and rendered in the
  // grant prompt (optionalStringArray pushes the raw item, never a trimmed
  // one). Checked on the raw pattern, not `parsed.host`, so this catches the
  // padding parseConnectPattern's own trim would otherwise hide from us.
  if (pattern !== pattern.trim()) {
    reject(`${field} has leading or trailing whitespace: ${describeValue(pattern)}`)
  }
  const parsed = parseConnectPattern(pattern)
  if (parsed === null) {
    reject(`${field} is not a valid host:port pattern: ${describeValue(pattern)}`)
  }
  if (parsed.port !== '*' && parsePortRange(parsed.port) === null) {
    reject(`${field} has a malformed port: ${describeValue(pattern)}`)
  }
  validateConnectHost(parsed.host, pattern, field, kind)
}

/**
 * The host half of a connect/send pattern -- previously unchecked entirely
 * (finding 2). The DECISION (which hosts a manifest may declare, and why --
 * every reason here is one `hostMatches` would deny on EVERY call, so
 * rejecting it up front can never refuse a pattern the runtime would
 * otherwise have honoured) now lives in `declarableConnectHostRejection`
 * (`../../broker/policy/connect-patterns.js`): `../broker/policy/request-
 * grant.ts` needs the exact same grammar for its own `requestGrant()` check
 * (R2-01), and `src/broker/` may never import `src/loader/`
 * (`../broker/README.md`) -- the same precedent `policy/manifest-
 * patterns.ts` already set for `patternSetFromCapabilities`. What stays
 * here is only the developer-facing MESSAGE per rejection reason -- one
 * implementation of the grammar, one of the wording (code-guidelines.md
 * Rule 3), never two of either.
 */
function validateConnectHost (host: string, pattern: string, field: string, kind: ConnectPatternKind): void {
  const rejection = declarableConnectHostRejection(host, pattern, kind)
  if (rejection === null) return
  switch (rejection) {
    case 'wildcard-needs-wildcard-port':
      reject(
        `${field}: udp.send accepts the "*" wildcard host only paired with a "*" port, as "*:*" ` +
        `(a wildcard with a bounded port is accepted for tcp.connect and https.connect only) -- got ${describeValue(pattern)}`
      )
      break
    case 'bracketed-wildcard':
      reject(`${field}: write the wildcard host as "*", never bracketed -- got ${describeValue(pattern)}`)
      break
    case 'sub-glob':
      reject(
        `${field}: sub-glob hosts are not supported -- ${describeValue(host)} would match nothing ` +
        `at connect time (connect-patterns.ts has no sub-glob support); write the literal host instead`
      )
      break
    case 'non-ascii':
      reject(`${field} has a non-ASCII host: ${describeValue(host)}`)
      break
    case 'too-long':
      reject(`${field} host exceeds ${MAX_HOST_LENGTH} characters: ${describeValue(host)}`)
      break
    case 'not-canonical':
      reject(`${field} host is not written canonically (whitespace or case) -- write it exactly as it will be compared: ${describeValue(host)}`)
      break
    case 'empty-label':
      reject(`${field} host has an empty label: ${describeValue(host)}`)
      break
    case 'address-not-canonical':
      reject(`${field} host is address-shaped but not written canonically, so it matches nothing at connect time: ${describeValue(host)}`)
      break
  }
}

export function validateSchemeName (scheme: string, field: string): void {
  if (scheme.length > MAX_SCHEME_LENGTH) reject(`${field} exceeds ${MAX_SCHEME_LENGTH} characters`)
  if (!SCHEME_PATTERN.test(scheme)) reject(`${field} is not a valid URI scheme (RFC 3986): ${describeValue(scheme)}`)
}

function validateCurveName (curve: string, field: string): void {
  if (curve.length === 0 || curve.length > MAX_CURVE_LENGTH) {
    reject(`${field} must be 1-${MAX_CURVE_LENGTH} characters`)
  }
  if (UNSAFE_TEXT_CHARS.test(curve)) reject(`${field} contains control characters`)
}

// --- capability shapes -------------------------------------------------------

/**
 * `tcp.listen`/`udp.bind` (ADR-0034): a `local` list, a `network` list, or
 * both -- at least one is required, the same "an optional list rejects
 * empty presence" rule every other list in this file follows, applied here
 * to the whole pair rather than to either list alone. Shared by `readTcp`
 * and `readUdp`, since both fields carry the identical shape.
 */
function readBindScopes (raw: unknown, path: string): BindScopes {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, BIND_SCOPES_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const local = optionalStringArray(raw, path, 'local', MAX_PATTERNS, (pattern, i) => {
    validatePortRangePattern(pattern, `${path}.local[${i}]`)
  })
  const network = optionalStringArray(raw, path, 'network', MAX_PATTERNS, (pattern, i) => {
    validatePortRangePattern(pattern, `${path}.network[${i}]`)
  })
  if (local === undefined && network === undefined) {
    reject(`${path} must declare "local", "network" or both`)
  }

  const result: { local?: readonly Pattern[], network?: readonly Pattern[] } = {}
  if (local !== undefined) result.local = local
  if (network !== undefined) result.network = network
  return result
}

function readTcp (raw: unknown, path: string): TcpCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, TCP_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const connect = optionalStringArray(raw, path, 'connect', MAX_PATTERNS, (pattern, i) => {
    validateConnectPattern(pattern, `${path}.connect[${i}]`, 'tcp.connect')
  })
  const listenRaw = ownProperty(raw, 'listen', isAny)
  const listen = listenRaw === undefined ? undefined : readBindScopes(listenRaw, `${path}.listen`)

  // `router` is a list of port ranges, in `listen`'s grammar: no `*`, a declared range, no privileged port.
  const router = optionalStringArray(raw, path, 'router', MAX_PATTERNS, (pattern, i) => {
    validatePortRangePattern(pattern, `${path}.router[${i}]`)
  })

  const askConnect = ownProperty(raw, 'askConnect', isAny)
  if (askConnect !== undefined && askConnect !== true) reject(`${path}.askConnect must be true or omitted, got ${describeValue(askConnect)}`)
  if (askConnect === true && (connect === undefined || connect.length === 0)) reject(`${path}.askConnect needs ${path}.connect: an address asked for at use is added to what connect names`)

  const result: { connect?: readonly Pattern[], listen?: BindScopes, router?: readonly Pattern[], askConnect?: true } = {}
  if (connect !== undefined) result.connect = connect
  if (listen !== undefined) result.listen = listen
  if (router !== undefined) result.router = router
  if (askConnect === true) result.askConnect = true
  return result
}

function readUdp (raw: unknown, path: string): UdpCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, UDP_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const bindRaw = ownProperty(raw, 'bind', isAny)
  const bind = bindRaw === undefined ? undefined : readBindScopes(bindRaw, `${path}.bind`)
  const send = optionalStringArray(raw, path, 'send', MAX_PATTERNS, (pattern, i) => {
    validateConnectPattern(pattern, `${path}.send[${i}]`, 'udp.send')
  })

  const result: { bind?: BindScopes, send?: readonly Pattern[] } = {}
  if (bind !== undefined) result.bind = bind
  if (send !== undefined) result.send = send
  return result
}

/**
 * `https.connect` (ADR-0017, contracts/manifest.ts's `HttpsCapability`) --
 * A164 (docs/open-questions.md): this reader never existed, so a manifest
 * declaring it was rejected outright by `readNet`'s own `NET_KEYS` allowlist
 * below, both at install (`fetch/bundle.ts` calls this same `parseManifest`)
 * and every time a pinned bundle's manifest is read back
 * (`createAppRequestHandler`). Found while building A158's hydration tests,
 * which need a real pinned manifest that actually declares `https.connect`.
 *
 * Same host:port syntax as `readTcp`'s own `connect` field (contracts'
 * own doc: "same syntax as TcpCapability.connect") -- `validateConnectPattern`
 * reused rather than re-implemented (code-guidelines.md Rule 3). The
 * "matched against the hostname, not the resolved address" difference
 * `HttpsCapability.connect`'s own doc names is a RUNTIME check
 * (`checkConnectSecure`), not a syntax rule, so it has no bearing here.
 */
function readHttps (raw: unknown, path: string): HttpsCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, HTTPS_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const connect = optionalStringArray(raw, path, 'connect', MAX_PATTERNS, (pattern, i) => {
    validateConnectPattern(pattern, `${path}.connect[${i}]`, 'https.connect')
  })

  return connect === undefined ? {} : { connect }
}

function readNet (raw: unknown, path: string): NetCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, NET_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const tcpRaw = ownProperty(raw, 'tcp', isAny)
  const udpRaw = ownProperty(raw, 'udp', isAny)
  const httpsRaw = ownProperty(raw, 'https', isAny)

  const result: { tcp?: TcpCapability, udp?: UdpCapability, https?: HttpsCapability, concurrentSockets?: number } = {}
  if (tcpRaw !== undefined) result.tcp = readTcp(tcpRaw, `${path}.tcp`)
  if (udpRaw !== undefined) result.udp = readUdp(udpRaw, `${path}.udp`)
  if (httpsRaw !== undefined) result.https = readHttps(httpsRaw, `${path}.https`)

  // NOT bounded against LIMITS.concurrentSockets here. The broker clamps it
  // instead (GrantLedger.socketAllowance), so raising or lowering the platform
  // ceiling never turns an already-published manifest into an invalid one --
  // see contracts/manifest.ts's own note on the field.
  const declared = readPositiveInteger(raw, path, 'concurrentSockets')
  if (declared !== undefined) result.concurrentSockets = declared
  return result
}

/**
 * The declared-quota grammar, shared by `fs.quotaBytes` and
 * `net.concurrentSockets` (code-guidelines.md Rule 3 -- the REASON is shared,
 * not just the shape: both are an app declaring a positive integer budget the
 * broker then enforces).
 */
function readPositiveInteger (raw: Record<string, unknown>, path: string, field: string): number | undefined {
  const value = ownProperty(raw, field, isAny)
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    reject(`${path}.${field} must be a finite number, got ${describeValue(value)}`)
  }
  if (!Number.isInteger(value)) reject(`${path}.${field} must be an integer, got ${value}`)
  if (value <= 0) reject(`${path}.${field} must be positive, got ${value}`)
  if (!Number.isSafeInteger(value)) reject(`${path}.${field} exceeds Number.MAX_SAFE_INTEGER`)
  return value
}

function readFs (raw: unknown, path: string): FsCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, FS_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const quotaBytes = readPositiveInteger(raw, path, 'quotaBytes')
  return quotaBytes === undefined ? {} : { quotaBytes }
}

/**
 * ADR-0019's `web.contexts` grammar: each entry is an EXACT
 * `https://host[:port]` origin -- no wildcard, no path, no userinfo, no
 * query or fragment, no address literal outside public unicast (T12) and no
 * localhost name -- and `url.origin === input` is what makes the canonical
 * form the ONLY accepted spelling (capability-api.ts's own doc on
 * `WebCapability.contexts`), the same "write it exactly as it will be
 * compared" rule `validateConnectHost`'s `not-canonical` case already
 * enforces for a connect pattern's host, applied here to a whole origin
 * string. A grant's `patterns` for `web.context` compare these strings
 * exactly (manifest.ts's own doc), so a second spelling of the same origin
 * would silently fail to match the one the person actually consented to.
 *
 * The GRAMMAR itself is `webContextOriginRejection`
 * (`../../broker/policy/web-context-origin.js`), shared with `../broker/
 * capabilities/web.ts`'s own runtime gate -- one implementation of the rule
 * (code-guidelines.md Rule 3, the same split `declarableConnectHostRejection`
 * already uses for tcp.connect/https.connect); this function owns only the
 * developer-facing MESSAGE per reason.
 */
function validateWebContextOrigin (origin: string, field: string): void {
  const rejection = webContextOriginRejection(origin)
  if (rejection === null) return
  switch (rejection) {
    case 'unparseable':
      reject(`${field} is not a valid URL: ${describeValue(origin)}`)
      break
    case 'not-https':
      reject(`${field} must be an https origin: ${describeValue(origin)}`)
      break
    case 'wildcard-host':
      reject(`${field} must be an EXACT origin -- no wildcard host is accepted: ${describeValue(origin)}`)
      break
    case 'userinfo':
      reject(`${field} must carry no userinfo: ${describeValue(origin)}`)
      break
    case 'query-or-fragment':
      reject(`${field} must carry no query or fragment: ${describeValue(origin)}`)
      break
    case 'path':
      reject(`${field} must carry no path beyond the bare origin: ${describeValue(origin)}`)
      break
    case 'not-canonical':
      reject(
        `${field} is not written in its own canonical origin form -- write it exactly as its ` +
        `own \`new URL(...).origin\` (capability-api.ts's WebCapability.contexts): ${describeValue(origin)}`
      )
      break
    case 'address-not-public-unicast':
      reject(`${field} host is an address literal outside public unicast (security-model.md T12): ${describeValue(origin)}`)
      break
    case 'localhost-name':
      reject(`${field} host may not be a localhost name (RFC 6761 SS6.3, the whole .localhost namespace): ${describeValue(origin)}`)
      break
  }
}

function readWeb (raw: unknown, path: string): WebCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, WEB_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const contexts = optionalStringArray(raw, path, 'contexts', MAX_PATTERNS, (origin, i) => {
    validateWebContextOrigin(origin, `${path}.contexts[${i}]`)
  })
  const embedRaw = ownProperty(raw, 'embed', isAny)
  const embed = embedRaw === undefined ? undefined : readEmbed(embedRaw, `${path}.embed`)

  const result: { contexts?: readonly string[], embed?: EmbedCapability } = {}
  if (contexts !== undefined) result.contexts = contexts
  if (embed !== undefined) result.embed = embed
  return result
}

function readIdCapability (raw: unknown, path: string): IdCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, ID_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  // `curve` is a free-form string by design (derive-p256.ts: "the contract
  // types curve as a free-form string" -- an unsupported curve is a runtime
  // 'invalid', not a manifest-shape error), so only hygiene is checked here.
  const curves = optionalStringArray(raw, path, 'curves', MAX_CURVES, (curve, i) => {
    validateCurveName(curve, `${path}.curves[${i}]`)
  })
  return curves === undefined ? {} : { curves }
}

/** Who the `capabilities` are read for: a site's manifest, or an integration's declaration (`./integration-capabilities.ts`). */
export interface CapabilitiesReader {
  /** Whether the reader is an integration's declaration. Only an integration may declare `net.tcp.router` or `native`: a site has no door that opens a port on the router or runs a program. Only a site may declare `bare`: a program run as the person is never an integration's. Omitted, it is a site's. */
  readonly integration?: boolean
}

/** Reads and validates the `capabilities` sub-tree. Called from manifest.ts's readManifest, for a site, and from ./integration-capabilities.ts, for an integration. */
export function readCapabilities (raw: unknown, path: string, reader: CapabilitiesReader = {}): Capabilities {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, CAPABILITIES_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const netRaw = ownProperty(raw, 'net', isAny)
  const fsRaw = ownProperty(raw, 'fs', isAny)
  const idRaw = ownProperty(raw, 'id', isAny)
  const webRaw = ownProperty(raw, 'web', isAny)
  const mediaRaw = ownProperty(raw, 'media', isAny)
  const devicesRaw = ownProperty(raw, 'devices', isAny)
  const nativeRaw = ownProperty(raw, 'native', isAny)
  const bareRaw = ownProperty(raw, 'bare', isAny)
  const protocols = optionalStringArray(raw, path, 'protocols', MAX_PROTOCOLS, (scheme, i) => {
    validateSchemeName(scheme, `${path}.protocols[${i}]`)
  })

  const result: { -readonly [K in keyof Capabilities]?: Capabilities[K] } = readPresenceCapabilities(raw, path)
  if (netRaw !== undefined) result.net = readNet(netRaw, `${path}.net`)
  if (fsRaw !== undefined) result.fs = readFs(fsRaw, `${path}.fs`)
  if (idRaw !== undefined) result.id = readIdCapability(idRaw, `${path}.id`)
  if (webRaw !== undefined) result.web = readWeb(webRaw, `${path}.web`)
  if (mediaRaw !== undefined) result.media = readMedia(mediaRaw, `${path}.media`)
  if (devicesRaw !== undefined) result.devices = readDevices(devicesRaw, `${path}.devices`)
  // Refused before it is read: a site's manifest learns nothing of what a program's description must hold.
  if (nativeRaw !== undefined) {
    if (reader.integration !== true) reject(`${path}.native is refused: only an integration's declaration may run a program, and a site's manifest declares none`)
    result.native = readNative(nativeRaw, `${path}.native`)
  }
  if (bareRaw !== undefined) result.bare = readBare(bareRaw, `${path}.bare`)
  Object.assign(result, readBrowserReads(raw, path))
  if (protocols !== undefined) result.protocols = protocols
  if (reader.integration !== true && result.net?.tcp?.router !== undefined) {
    reject(`${path}.net.tcp.router is refused: only an integration's declaration may name router ports, and a site's manifest declares none`)
  }
  if (reader.integration === true && result.bare !== undefined) {
    reject(`${path}.bare is refused: only a site's manifest may name a program that runs on the computer, and an integration's declaration names none`)
  }
  return result
}
