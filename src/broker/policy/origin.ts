// Origin derivation -- the isolation key. Settled once, here, before the
// broker persists real grants: see ../README.md's "Settle the origin
// definition here" for why changing it later orphans every app's data.
// `URL` is a global -- no import needed for it.

import { classifyAddress } from './address.js'
import { MAX_HOST_LENGTH, normalizeHost } from './canonical-host.js'
import { isExtensionId } from './extension-id.js'

/**
 * Only these two schemes yield an origin.
 *
 * ALLOWLIST, never a denylist -- extending it to `file:`, `blob:`, `ws:` or
 * similar reopens the origin-collapse and opaque-origin-borrowing bugs a
 * denylist can't see (README.md, Design notes). `http:` stays: T13c forbids
 * PERSISTING a loopback/plain-http grant, not deriving one -- dev-mode and
 * the localhost fixture both need a real origin to scope a session grant to.
 */
const ORIGIN_BEARING_SCHEMES = ['http:', 'https:']

/**
 * Canonicalises the host the URL parser hands back.
 *
 * The parser has already lowercased it, converted IDN to punycode, and
 * collapsed IPv4 and IPv6 literals to one spelling each -- so `EXAMPLE.com`,
 * `0177.0.0.1` and `[0:0:0:0:0:0:0:1]` need nothing here.
 *
 * It does NOT strip the trailing root label: `x.example.` and `x.example`
 * parse to different hosts and therefore different origins. That is what a
 * browser does, and it is wrong for a key that names a storage directory.
 * Both spellings are the same DNS name, served by the same operator under the
 * same certificate, and the URL parser already strips the equivalent dot from
 * `127.0.0.1.` -- so leaving it on a DNS name gives one app two storage
 * domains, two grant ledger entries and two identity keys, reachable by
 * typing a character the address bar barely renders. Strip it.
 *
 * Exactly one dot, though. A host still carrying an empty label after that --
 * `x.example..`, `.x.example`, `a..b` -- is not a valid DNS name at all, and
 * mapping an unresolvable name onto a resolvable one is the collapse this
 * function exists to prevent. Reject rather than keep stripping.
 *
 * Returns null if the host cannot be a key.
 */
function canonicalHost (hostname: string): string | null {
  const host = hostname.endsWith('.') ? hostname.slice(0, -1) : hostname

  if (host.length === 0) return null
  // The parser bounds nothing, and an origin names a session partition, a
  // grant ledger key and a storage directory (T13b). 253 refuses nothing
  // real: a longer name cannot resolve, so it cannot serve an app.
  if (host.length > MAX_HOST_LENGTH) return null
  if (host.split('.').some((label) => label.length === 0)) return null

  return host
}

/**
 * URL to origin, or null if the URL has no origin that may key storage.
 *
 * Returns the web origin -- scheme + host + port, no trailing slash, default
 * ports omitted, so `https://x.example:443` and `https://x.example` are one
 * origin. Matches the `origin` field of a `Grant` (src/contracts/manifest.ts).
 *
 * NOT AN AUTHENTICATION BOUNDARY. This normalises a string; it does not
 * establish who sent it. `originFromUrl(payload.url)` on anything reaching the
 * broker over IPC is T3 in one line -- the renderer picks the string, so the
 * renderer picks the origin, and the return type looks identical to the
 * authenticated one. The broker's caller identity comes from
 * `originFromSenderFrame` and from nowhere else.
 *
 * One further property the return value does NOT carry, which the caller is
 * responsible for: whether it is safe as a path segment. It is not: it
 * contains `://`. Storage directories are `sha256(origin)` (T13b), never the
 * string.
 *
 * Whether the origin may be PERSISTED is a second such property -- see
 * `isPersistableOrigin`, below, which answers it now that a real consumer
 * (A23's own "Needed by") exists.
 */
export function originFromUrl (url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }

  if (!ORIGIN_BEARING_SCHEMES.includes(parsed.protocol)) return null

  const host = canonicalHost(parsed.hostname)
  if (host === null) return null

  // `parsed.port` is already '' when the port is the scheme's default -- the
  // URL parser drops it during parsing, which is what makes :443 and no port
  // the same origin here.
  const port = parsed.port === '' ? '' : `:${parsed.port}`

  return `${parsed.protocol}//${host}${port}`
}

/** The longest local-file key: it names a grant row and a data directory, so it is bounded as a host is. */
export const MAX_LOCAL_FILE_KEY_LENGTH = 2048

/**
 * The isolation key of a document opened from this computer: its `file:` URL
 * with an empty host, no query and no fragment, or null for anything else.
 *
 * Each file is its own key, so a sibling in the same folder is another origin
 * and a moved or renamed file is asked again. The path is what the URL parser
 * hands back, so dot segments are already resolved. A host (a share), a path
 * starting with `//` (UNC on Windows) and a key over
 * `MAX_LOCAL_FILE_KEY_LENGTH` are refused. `originFromUrl` answers null
 * for `file:`, so a caller that derives a web origin denies a local file.
 */
export function localFileKey (url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }

  if (parsed.protocol !== 'file:' || parsed.hostname !== '') return null
  if (parsed.pathname.startsWith('//')) return null

  const key = `file://${parsed.pathname}`
  return key.length > MAX_LOCAL_FILE_KEY_LENGTH ? null : key
}

/** True when `key` is exactly what `localFileKey` produces. */
export function isLocalFileKey (key: string): boolean {
  return localFileKey(key) === key
}

/** The key that isolates a document: its web origin, or its local-file key. Null for any other scheme. */
export function isolationKeyFromUrl (url: string): string | null {
  return originFromUrl(url) ?? localFileKey(url)
}

/**
 * RFC 6761 SS6.3 reserves the WHOLE `.localhost` namespace for loopback, not
 * just the bare label -- Chromium resolves the entire subtree that way
 * without consulting DNS at all, so `app.localhost` is as much loopback as
 * `localhost` is. `classifyAddress` only recognises address LITERALS, so a
 * name check is the only way to catch either; a resolver-based check would be
 * resolver-dependent where Chromium's own behaviour is not.
 *
 * `normalizeHost` first: `URL.hostname` keeps a trailing root-label dot
 * (`new URL('https://localhost.').hostname` is `'localhost.'`), which
 * neither equality check below would recognise as the `.localhost` namespace.
 *
 * Exported so a second caller checking name-based loopback outside this file
 * (`../../loader/fetch/install-origin.ts`'s T12 guard, which fetches through
 * Electron's `net.fetch` -- the same Chromium behaviour this comment
 * describes) reuses this rather than a second copy (Rule 3).
 */
export function isLocalhostName (host: string): boolean {
  const normalized = normalizeHost(host)
  return normalized === 'localhost' || normalized.endsWith('.localhost')
}

/** This machine: a loopback literal in any spelling `classifyAddress` accepts, or a `localhost` name, which Chromium resolves to loopback itself and never puts on the wire. */
export function isLoopbackHost (host: string): boolean {
  return isLocalhostName(host) || classifyAddress(host) === 'loopback'
}

/**
 * True only if `origin` (already in `originFromUrl`'s canonical shape) may
 * ever be written to disk -- T13c: never persist grants for loopback or
 * plain-`http` origins (security-model.md). Session-scoped, re-prompted every
 * launch, is the answer for everything this returns false for.
 *
 * A local-file key (`localFileKey`) is persistable: its grants and data are
 * keyed to the exact path and last as a website's do. Any other `file:` string
 * is refused. For a web origin that leaves scheme and host to check:
 *   - `http:` is refused outright, regardless of host -- the "plain-http"
 *     half of T13c.
 *   - The whole `.localhost` NAMESPACE is refused by name, not just the bare
 *     label: RFC 6761 SS6.3 reserves every name ending in `.localhost` for
 *     loopback, and Chromium resolves the subtree that way, so
 *     `app.localhost` is as much loopback as `localhost` is.
 *     `classifyAddress` below only recognises address LITERALS, so a name
 *     check is the only way to catch either.
 *   - Every other host is classified via `./address.ts`'s `classifyAddress`,
 *     the ONE place this codebase decides what counts as loopback (T12's own
 *     table). Both 'loopback' AND 'unspecified' are refused: `0.0.0.0` and
 *     `[::]` are a separate AddressClass there, but connecting to either
 *     reaches 127.0.0.1 on Linux and macOS, which is exactly the reachability
 *     T13c is about. An ordinary DNS name classifies as 'unparseable', which
 *     is correctly neither -- this function does not (and must not) reject
 *     every address `classifyAddress` would flag; T13c names loopback
 *     specifically, not the wider private/link-local/reserved ranges T12
 *     blocks for a different reason (outbound `net.connect`, not what may be
 *     written to disk).
 *
 * Takes an already-canonical origin, same as `canonicalHost`. It runs the
 * host through `canonicalHost` anyway rather than trusting that: a caller
 * that skipped the step would otherwise spell its way past the name checks
 * above with a trailing root label (`localhost.`), and failing closed on a
 * host that cannot be canonicalised at all is free here.
 */
export function isPersistableOrigin (origin: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }

  if (parsed.protocol === 'file:') return isLocalFileKey(origin)
  if (parsed.protocol !== 'https:') return false

  const host = canonicalHost(parsed.hostname)
  if (host === null) return false
  if (isLocalhostName(host)) return false

  const cls = classifyAddress(host)
  return cls !== 'loopback' && cls !== 'unspecified'
}

/**
 * Whether a page at `origin` (already in `originFromUrl`'s or `localFileKey`'s shape) is one nothing on the network can rewrite: `https:`, a file
 * of this computer, or `http:` to this machine, which never leaves it. This is the line a browser draws for a secure context. A plain-`http:` page
 * to anywhere else is served in the clear, so whoever is on the way to it writes its script, and a feature that moves money or keys on its word
 * does not take its requests.
 */
export function isSecurePageOrigin (origin: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }
  if (parsed.protocol === 'file:') return isLocalFileKey(origin)
  if (parsed.protocol === 'https:') return canonicalHost(parsed.hostname) !== null
  if (parsed.protocol !== 'http:') return false
  const host = canonicalHost(parsed.hostname)
  return host !== null && isLoopbackHost(host)
}

/**
 * The shape of Electron's `WebFrameMain` that origin derivation reads.
 * Structural on purpose: the broker passes the real frame, every test passes a
 * literal, and this file stays importable without electron.
 *
 * NEITHER FIELD IS RENDERER-SUPPLIED. Electron computes both in the browser
 * process -- `url` from `GetLastCommittedURL()`, `origin` from the RFC 6454
 * serialisation of `GetLastCommittedOrigin()`. A compromised renderer can set
 * neither. What security-model.md T3 forbids trusting is an origin the
 * renderer puts in the IPC PAYLOAD; this function never sees one and must
 * never be handed one (see `originFromUrl`'s warning).
 */
export interface SenderFrameLike {
  /** The frame's committed URL. */
  readonly url?: string | undefined
  /**
   * The frame's origin as Chromium computes it, serialised per RFC 6454.
   * The four-character string `'null'` for an opaque origin.
   */
  readonly origin?: string | undefined
}

/**
 * Sender frame to origin, or null if the frame has no origin to speak for.
 *
 * BOTH FIELDS ARE READ, AND THEY MUST AGREE. Neither is sufficient alone, and
 * each covers the other's blind spot:
 *
 *   - `url` alone cannot see an OPAQUE origin. A top-level document served
 *     with `Content-Security-Policy: sandbox`, or a sandboxed iframe, keeps
 *     its ordinary https URL while Chromium gives it no origin at all.
 *     Verified against real Electron 44: url `http://127.0.0.1:PORT/sandboxed`
 *     with origin `'null'`. T13b requires opaque origins -- and it names
 *     sandboxed frames explicitly -- be rejected OUTRIGHT, and the URL simply
 *     does not carry the fact. Deriving from the URL alone hands such a frame
 *     the embedding app's entire grant set.
 *   - `origin` alone cannot see a BORROWED origin. `blob:https://x.example/u`
 *     serialises to the real `https://x.example`, and an `about:blank` child
 *     frame inherits its parent's origin while its url stays `about:blank`.
 *     T13b wants both refused; the origin field reports both as ordinary.
 *
 * So: derive from the url, and require Chromium to independently agree. A
 * disagreement means an opaque origin, a borrowed one, or an assumption of
 * ours that has broken. Every one of those answers is denial.
 *
 * Both are compared AFTER canonicalisation, because A14 (owner, 2026-08-26)
 * strips the trailing root label and Chromium does not -- comparing raw
 * strings would deny every trailing-dot app by way of our own deviation.
 *
 * The caller must pass `event.senderFrame` captured SYNCHRONOUSLY at message
 * receipt, and must re-derive on every call: origin is per frame, never per
 * `WebContents`. A `WebContents` is a tab, and Electron re-injects the preload
 * on every navigation, so a granted app that navigates itself to a hostile
 * origin would keep the grant ledger pointing at the app (security-model.md T3
 * and its 2026-08-25 correction).
 *
 * Rejects the unbound frame in all the forms it arrives in: absent, never
 * navigated (`url` is ''), `about:blank` or `about:srcdoc`, and disposed --
 * which throws on property access rather than returning anything.
 */
export function originFromSenderFrame (frame: SenderFrameLike | null | undefined): string | null {
  if (frame == null) return null

  let url: string | undefined
  let claimed: string | undefined
  try {
    // A destroyed WebFrameMain throws on either access. T3's own correction
    // notes that an async handler can resolve after the frame is detached, so
    // this is an expected condition, and the answer is denial, not a crash
    // that takes the IPC handler with it.
    url = frame.url
    claimed = frame.origin
  } catch {
    return null
  }

  // Both values cross from Electron at runtime; the types above are a claim,
  // not a guarantee. A frame that cannot state its own origin is not one we
  // will speak for.
  if (typeof url !== 'string' || typeof claimed !== 'string') return null

  const derived = originFromUrl(url)
  if (derived === null) return null

  // `originFromUrl('null')` is null, which is how the opaque case is caught:
  // no serialised opaque origin can equal a real one.
  if (originFromUrl(claimed) !== derived) return null

  return derived
}

/** The origin Chromium reports for a document loaded from `file:`. */
const LOCAL_FILE_FRAME_ORIGIN = 'file://'

/**
 * Sender frame to the key it speaks for: its web origin as `originFromSenderFrame`
 * derives it, or, for a document opened from this computer, its local-file key.
 *
 * A file document counts only while Chromium reports the file origin: a
 * sandboxed one is opaque (`'null'`) and is refused as a sandboxed web frame
 * is. A file URL with a web origin, or a web URL with the file origin, is a
 * disagreement and is refused.
 */
export function callerKeyFromSenderFrame (frame: SenderFrameLike | null | undefined): string | null {
  const key = frameKey(frame)
  return key !== null && isReservedPrincipalKey(key) ? null : key
}

/**
 * The first characters of a principal that is not a site (`principal.ts`). A frame never speaks for one:
 * only main, from what it has verified, builds such a principal.
 */
export const RESERVED_PRINCIPAL_PREFIXES: readonly string[] = ['internal:', 'integration:', 'chrome-extension:']

/** Whether `key` is spelled as an internal or integration principal, whatever produced it. */
export function isReservedPrincipalKey (key: string): boolean {
  return RESERVED_PRINCIPAL_PREFIXES.some((prefix) => key.startsWith(prefix))
}

function frameKey (frame: SenderFrameLike | null | undefined): string | null {
  const web = originFromSenderFrame(frame)
  if (web !== null || frame == null) return web

  let url: string | undefined
  let claimed: string | undefined
  try {
    url = frame.url
    claimed = frame.origin
  } catch {
    return null
  }
  if (typeof url !== 'string' || claimed !== LOCAL_FILE_FRAME_ORIGIN) return null
  return localFileKey(url)
}

/**
 * A frame's origin is not the whole story: the frame must also be the top
 * frame of the WebContents making the call (never a subframe, an embed
 * guest, or a web-context document speaking for a top-level origin it does
 * not run as), and that WebContents must be ATTRIBUTED to `origin` -- the
 * second question `attributed` answers, injected because deciding it needs
 * facts this policy layer never reaches for itself (README.md's "what this
 * must never import"): the loader's bundle cache, and a per-document record
 * of what a document's session was found to be AT ITS OWN COMMIT.
 *
 * Attribution is decided once, when a document commits, not re-decided
 * under a live document on every call -- see
 * `../../main/sessions/session-attribution.ts` for the three-way rule
 * `attributed` implements (a cache-served origin checked live and
 * strictly; an already-committed document's own recorded answer; a live
 * check as the fallback when no record exists yet) and that directory's
 * README for why it is shaped this way. This is what lets an already-open,
 * already-attributed document survive a change to which session `origin`
 * belongs in NEXT (its pinned copy going away; a grant or a revoke changes
 * no session, ADR-0044) -- it keeps calling successfully until it next
 * navigates, rather than being denied everything the instant the change
 * lands underneath it.
 *
 * A document can still commit `origin` while sitting in the wrong session:
 * a non-typed navigation (a link, a redirect, a script, back/forward) lands
 * in whatever session the view already had, and only a later
 * `did-navigate` handler moves it -- so a broker call made in the gap
 * between the two is refused as `origin` from a session `origin` does not
 * own (its grants, its cached bundle, another origin's cookies), and stays
 * refused through that WebContents even after the swap, since the swap
 * replaces the view (a fresh WebContents) rather than fixing this one's
 * record.
 */
export function isAttributedSession (
  senderFrame: unknown,
  sender: { readonly mainFrame: unknown } | undefined,
  origin: string,
  attributed: (sender: unknown, origin: string) => boolean
): boolean {
  if (sender === undefined || senderFrame === null) return false
  if (senderFrame !== sender.mainFrame) return false
  return attributed(sender, origin)
}

/**
 * The principal of an extension, when `frame` is the top frame of one of its own pages (a popup, an options page, a tab it
 * opened) and the extension is running; null for everything else. Like `originFromSenderFrame`, it reads the committed `url`
 * and Chromium's own `origin` and requires them to agree, so a sandboxed page (an opaque origin) is refused; it never sees a
 * payload. The frame must be the main frame of its WebContents: a frame of an extension inside a website's page is a frame
 * the website's own script can drive. `running` is main's answer for an id, so a disabled or removed extension holds nothing.
 *
 * Only a call that may be made as an extension asks (`use.*`); every other method goes through `callerKeyFromSenderFrame`,
 * which refuses this frame.
 */
export function extensionPrincipalOf (
  frame: SenderFrameLike | null | undefined,
  sender: { readonly mainFrame: unknown } | undefined,
  running: (id: string) => boolean
): string | null {
  if (frame == null || sender === undefined || frame !== sender.mainFrame) return null

  let url: string | undefined
  let claimed: string | undefined
  try {
    url = frame.url
    claimed = frame.origin
  } catch {
    return null
  }
  if (typeof url !== 'string' || typeof claimed !== 'string') return null

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'chrome-extension:' || parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null
  const id = parsed.hostname
  if (!isExtensionId(id) || claimed !== `chrome-extension://${id}`) return null
  return running(id) ? `chrome-extension://${id}` : null
}
