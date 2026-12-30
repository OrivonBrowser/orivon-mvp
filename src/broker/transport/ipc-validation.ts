// Everything that decides whether a message from an untrusted renderer is
// well-formed. Split out of ./ipc.ts under code-guidelines.md Rule 2 -- by
// concern, not by line count: this is one job (shape validation at the trust
// boundary) and ./ipc.ts keeps the other (dispatch, wiring, the subsystem).
//
// WHY THESE GUARDS EXIST AT ALL, restated here because this file is now the
// place a reader meets them first: contextBridge only gates what a PAGE's JS
// can construct. A compromised renderer PROCESS reaches CONTROL_CHANNEL
// directly over Chromium's own IPC pipe, so nothing arriving there is
// trusted because the preload is well-behaved -- not the payload, and not
// the envelope carrying it.

import type { BindScope, DnsRecordType, IpFamily, Pattern, RequestEnvelope } from '../../contracts/index.js'
import { LIMITS } from '../../contracts/index.js'
import { isBindScope, isIpFamily } from '../policy/bind-scope.js'
import { MAX_PATTERNS } from '../policy/connect.js'
import { NO_BUDGET } from '../../main/channels.js'
import { mayCarryNoBudget } from './control-methods.js'

export { type ControlMethod, isControlMethod } from './control-methods.js'
export type { BrowserReadsCtx, ControlCtx, RequestGrantCaller, RequestGrantCtx, SchemeCtx, SchemeHost, TrustCtx } from './control-ctx.js'
export type { InstallBegin, InstallHost } from './install-host.js'
export type { PayBegin, PayCtx, PayGrant, PayHost, PayStatusAnswer, PayStatusCall } from './pay-host.js'

export interface FsReadFileParams { readonly path: string }
export interface FsWriteFileParams { readonly path: string, readonly data: Uint8Array }
/** Shared shape for fs.mkdir and fs.rm -- both take just a path and an optional recursive flag. */
export interface FsPathWithRecursiveParams { readonly path: string, readonly recursive?: boolean }
export interface FsReaddirParams { readonly path: string, readonly kinds?: boolean }
/** The dates are shape-checked here; their range is the broker's (`capabilities/fs-entries.ts`). */
export interface FsUtimesParams { readonly path: string, readonly atimeMs?: number, readonly mtimeMs?: number }
export interface FsChmodParams { readonly path: string, readonly mode: number }
export interface FsStatParams { readonly path: string }
export interface FsRenameParams { readonly from: string, readonly to: string }
export interface FsOpenParams { readonly path: string, readonly flags: string }
/**
 * `orivon.fs.userSelected`'s wire payload -- both `directory` and `multiple`
 * optional, matching `capability-api.ts`'s own overload split (`{directory:
 * true}` for a folder, `{directory?: false, multiple?: boolean}` for files).
 * Shape validation accepts EITHER call; `transport/dispatch/fs.ts`'s own case routes
 * `directory: true` to a `DirectoryHandle` acquisition (A195) and everything
 * else to the pre-existing file shape.
 */
export interface FsUserSelectedParams { readonly directory?: boolean, readonly multiple?: boolean }
/** Shared by fs.fstat, fs.sync and fs.close -- all three name only the handle. */
export interface FsHandleIdParams { readonly id: string }
export interface FsHandleReadParams { readonly id: string, readonly position: number, readonly length: number }
export interface FsHandleWriteParams { readonly id: string, readonly position: number, readonly data: Uint8Array }
export interface FsHandleTruncateParams { readonly id: string, readonly length: number }

export interface IdPublicKeyParams { readonly curve: string }
export interface IdSignParams { readonly curve: string, readonly payload: Uint8Array }
/** `secrets.available` takes no payload of its own -- the origin alone decides the answer. */
export interface SecretsEncryptParams { readonly plaintext: Uint8Array }
export interface SecretsDecryptParams { readonly ciphertext: Uint8Array }
/** `trust.websiteScore` (ADR-0058). Whether the string names content is the lookup's to decide, never a shape error. */
export interface TrustWebsiteScoreParams { readonly address: string }
/** `trust.mark`: the same one string as `trust.websiteScore`, named for what the element reads it as. */
export interface TrustMarkParams { readonly of: string }
/** `web.openContext` (ADR-0019) -- `origin` is the CONTEXT's own origin, never this call's caller (that one is derived from the sender frame, T3, same as every other control method); `width`/`height` optional, `WebContextOptions`'s own default. */
export interface WebOpenContextParams { readonly origin: string, readonly width?: number, readonly height?: number }
export interface WebEvaluateParams { readonly id: string, readonly script: string, readonly timeoutMs?: number }
/** Shared by web.close and web.awaitClose -- both take exactly `{ id }` (code-guidelines.md Rule 3: same shape, same reason, `NetConnectParams`'s own precedent). Structurally identical to `NetCloseParams`/`FsHandleIdParams` too, but kept as its own name -- one name per surface even where payload shapes happen to coincide. */
export interface WebCloseParams { readonly id: string }
/** `web.setEmbedScript` (ADR-0039). The byte cap is the broker's check (capabilities/embed.ts); the length bound here is shape hygiene against a payload no honest caller sends. */
export interface WebSetEmbedScriptParams { readonly source: string }
/** net.connect's payload. net.connectSecure's adds TLS options and has its own validator, ./secure-connect-params.ts. */
export interface NetConnectParams { readonly host: string, readonly port: number, readonly localPort?: number }
/** `router.open` and `router.close` (an integration host's own control channel, never a page's): the one port the router is asked about. */
export interface RouterPortParams { readonly port: number }
/**
 * Shared by net.udpBind and net.listen -- both take `{ port }` and an optional
 * `scope` (ADR-0034) and `family`, and
 * `isNetUdpBindParams` below validates either call's payload
 * (code-guidelines.md Rule 3: same shape, same reason).
 *
 * `port` of 0 is LEGAL here and means "any free port" -- the one place in this
 * file where zero is not a shape error. policy/bind.ts decides what it is
 * allowed to resolve to; this only checks it is an integer in range.
 */
export interface NetUdpBindParams { readonly port: number, readonly scope?: BindScope, readonly family?: IpFamily, readonly address?: string, readonly reuseAddress?: boolean }
export interface NetCloseParams { readonly id: string }
/** `net.cancel` (ADR-0071): the id of the page's own pending `net.connect` or `net.connectSecure` request, not a handle id. */
export interface NetCancelParams { readonly requestId: string }
/** `net.lookup` (d-0030) -- no port, unlike NetConnectParams: a lookup is bounded by the origin's held network grants, never by a port of its own. */
export interface NetLookupParams { readonly hostname: string }
/**
 * `orivon.fetch`'s one call over the control channel: the address as the page wrote it, and the two things its `init` may carry
 * (`contracts/fetch.ts`). What the address means is the reader's to judge; only its size is bounded here.
 */
export interface FetchOpenParams { readonly input: string, readonly method?: 'GET' | 'HEAD', readonly range?: string }
export interface NetSetNoDelayParams { readonly id: string, readonly on: boolean }
export interface NetSetKeepAliveParams { readonly id: string, readonly on: boolean, readonly initialDelayMs?: number }
/**
 * `app.requestSchemeHandler` and `app.isSchemeHandler`. The scheme is checked against the URI scheme grammar here,
 * so a value that is no scheme name is an 'invalid' call; whether the scheme may be routed is the shell's to decide.
 */
export interface AppSchemeParams { readonly scheme: string }
/** The wire shape of `CapabilityRequest` (capability-api.ts) -- untrusted, including `capability`, which `main/request-grant.ts` narrows against the manifest; this file only checks shape. */
export interface AppRequestGrantParams { readonly capability: string, readonly patterns?: readonly Pattern[] }

/** A URI scheme name, lower case as the manifest holds it (RFC 3986), short enough that no honest caller is refused. */
export function isAppSchemeParams (payload: unknown): payload is AppSchemeParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { scheme } = payload as { scheme?: unknown }
  return typeof scheme === 'string' && scheme.length <= 64 && /^[a-z][a-z0-9+.-]*$/.test(scheme)
}

export function isNetUdpBindParams (payload: unknown): payload is NetUdpBindParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { port, scope, family, address, reuseAddress } = payload as { port?: unknown, scope?: unknown, family?: unknown, address?: unknown, reuseAddress?: unknown }
  // What an address may be is the broker's to say (../capabilities/chosen-endpoint.ts).
  if (address !== undefined && typeof address !== 'string') return false
  if (reuseAddress !== undefined && typeof reuseAddress !== 'boolean') return false
  // `scope` is exactly 'local', 'network' or absent (an explicit `undefined`
  // is absent: it is what a caller that omitted it looks like after a
  // structured clone). Anything else is a shape error, never a default.
  if ((scope !== undefined && !isBindScope(scope)) || (family !== undefined && !isIpFamily(family))) return false
  return typeof port === 'number' && Number.isInteger(port) && port >= 0 && port <= 65535
}

export function isFsReadFileParams (payload: unknown): payload is FsReadFileParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { path?: unknown }).path === 'string'
}

export function isFsWriteFileParams (payload: unknown): payload is FsWriteFileParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { path?: unknown }).path === 'string' &&
    (payload as { data?: unknown }).data instanceof Uint8Array
}

/**
 * `recursive` is OPTIONAL, matching `capability-api.ts`'s
 * `opts?: { recursive?: boolean }` on both `mkdir` and `rm` -- an
 * `exactOptionalPropertyTypes`-safe check, so a payload that omits the key
 * entirely is just as valid as one carrying `recursive: false`.
 */
export function isFsPathWithRecursiveParams (payload: unknown): payload is FsPathWithRecursiveParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { path, recursive } = payload as { path?: unknown, recursive?: unknown }
  return typeof path === 'string' && (recursive === undefined || typeof recursive === 'boolean')
}

export function isFsReaddirParams (payload: unknown): payload is FsReaddirParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { path?: unknown }).path === 'string'
}

export function isFsChmodParams (payload: unknown): payload is FsChmodParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { path, mode } = payload as { path?: unknown, mode?: unknown }
  return typeof path === 'string' && typeof mode === 'number'
}

export function isFsUtimesParams (payload: unknown): payload is FsUtimesParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { path, atimeMs, mtimeMs } = payload as { path?: unknown, atimeMs?: unknown, mtimeMs?: unknown }
  return typeof path === 'string' &&
    (atimeMs === undefined || typeof atimeMs === 'number') && (mtimeMs === undefined || typeof mtimeMs === 'number')
}

export function isFsStatParams (payload: unknown): payload is FsStatParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { path?: unknown }).path === 'string'
}

export function isFsRenameParams (payload: unknown): payload is FsRenameParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { from?: unknown }).from === 'string' &&
    typeof (payload as { to?: unknown }).to === 'string'
}

export function isFsOpenParams (payload: unknown): payload is FsOpenParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { path?: unknown }).path === 'string' &&
    typeof (payload as { flags?: unknown }).flags === 'string'
}

export function isFsUserSelectedParams (payload: unknown): payload is FsUserSelectedParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { directory, multiple } = payload as { directory?: unknown, multiple?: unknown }
  return (directory === undefined || typeof directory === 'boolean') &&
    (multiple === undefined || typeof multiple === 'boolean')
}

export function isFsHandleIdParams (payload: unknown): payload is FsHandleIdParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { id?: unknown }).id === 'string'
}

/**
 * `position`/`length` are bounded to safe integers, never merely "a number"
 * -- `handle.read`'s own contract is explicit position, so `NaN`, `Infinity`
 * or a negative offset reaching the adapter is this file's job to refuse,
 * not `capabilities/fs.ts`'s (T1/T10's discipline: fail closed at the trust
 * boundary, not two layers in).
 */
export function isFsHandleReadParams (payload: unknown): payload is FsHandleReadParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { id, position, length } = payload as { id?: unknown, position?: unknown, length?: unknown }
  return typeof id === 'string' &&
    typeof position === 'number' && Number.isSafeInteger(position) && position >= 0 &&
    typeof length === 'number' && Number.isSafeInteger(length) && length >= 0
}

export function isFsHandleWriteParams (payload: unknown): payload is FsHandleWriteParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { id, position, data } = payload as { id?: unknown, position?: unknown, data?: unknown }
  return typeof id === 'string' &&
    typeof position === 'number' && Number.isSafeInteger(position) && position >= 0 &&
    data instanceof Uint8Array
}

export function isFsHandleTruncateParams (payload: unknown): payload is FsHandleTruncateParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { id, length } = payload as { id?: unknown, length?: unknown }
  return typeof id === 'string' && typeof length === 'number' && Number.isSafeInteger(length) && length >= 0
}

export function isIdPublicKeyParams (payload: unknown): payload is IdPublicKeyParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { curve?: unknown }).curve === 'string'
}

export function isIdSignParams (payload: unknown): payload is IdSignParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { curve?: unknown }).curve === 'string' &&
    (payload as { payload?: unknown }).payload instanceof Uint8Array
}

/** `LIMITS.secretBytes`-bounded here too, at the trust boundary, not only
 * inside capabilities/secrets.ts -- T1/T10's own discipline (see this file's
 * header): fail closed as early as the untrusted bytes are seen. */
export function isSecretsEncryptParams (payload: unknown): payload is SecretsEncryptParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { plaintext } = payload as { plaintext?: unknown }
  return plaintext instanceof Uint8Array && plaintext.byteLength <= LIMITS.secretBytes
}

/** The wire format's own fixed overhead (secret-seal.ts: 1 version byte,
 * 12-byte nonce, 16-byte AES-GCM tag) -- an honestly-produced ciphertext
 * never exceeds `LIMITS.secretBytes` plus exactly this much. */
const SECRET_WIRE_OVERHEAD_BYTES = 1 + 12 + 16

export function isSecretsDecryptParams (payload: unknown): payload is SecretsDecryptParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { ciphertext } = payload as { ciphertext?: unknown }
  return ciphertext instanceof Uint8Array && ciphertext.byteLength <= LIMITS.secretBytes + SECRET_WIRE_OVERHEAD_BYTES
}

export function isTrustWebsiteScoreParams (payload: unknown): payload is TrustWebsiteScoreParams {
  return typeof payload === 'object' && payload !== null && typeof (payload as { address?: unknown }).address === 'string'
}

export function isTrustMarkParams (payload: unknown): payload is TrustMarkParams {
  return typeof payload === 'object' && payload !== null && typeof (payload as { of?: unknown }).of === 'string'
}

/** `width`/`height` bounded to a safe finite number when present -- broker/capabilities/web.ts clamps to 1..7680 regardless, so this is shape hygiene, not the real range check. */
export function isWebOpenContextParams (payload: unknown): payload is WebOpenContextParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { origin, width, height } = payload as { origin?: unknown, width?: unknown, height?: unknown }
  return typeof origin === 'string' &&
    (width === undefined || (typeof width === 'number' && Number.isFinite(width))) &&
    (height === undefined || (typeof height === 'number' && Number.isFinite(height)))
}

/** `timeoutMs` is only shape-checked here; whether its value is acceptable is the broker's decision (capabilities/web.ts). */
export function isWebEvaluateParams (payload: unknown): payload is WebEvaluateParams {
  if (typeof payload !== 'object' || payload === null) return false
  const timeoutMs = (payload as { timeoutMs?: unknown }).timeoutMs
  return typeof (payload as { id?: unknown }).id === 'string' &&
    typeof (payload as { script?: unknown }).script === 'string' &&
    (timeoutMs === undefined || typeof timeoutMs === 'number')
}

export function isWebCloseParams (payload: unknown): payload is WebCloseParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { id?: unknown }).id === 'string'
}

export function isWebSetEmbedScriptParams (payload: unknown): payload is WebSetEmbedScriptParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { source } = payload as { source?: unknown }
  // A UTF-16 length is never more than the UTF-8 byte count, so this cannot
  // refuse a script the broker's own byte check would accept.
  return typeof source === 'string' && source.length <= LIMITS.embedScriptBytes
}

/** A port a holder may name as its own: a whole number from 1024 to 65535, what `tcp.router`'s patterns can ever cover. */
const isOwnPort = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65_535

export function isNetConnectParams (payload: unknown): payload is NetConnectParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { host, port, localPort } = payload as { host?: unknown, port?: unknown, localPort?: unknown }
  // What a port to leave from may be is the broker's to say (../capabilities/chosen-endpoint.ts).
  return typeof host === 'string' && typeof port === 'number' && (localPort === undefined || typeof localPort === 'number')
}

export function isRouterPortParams (payload: unknown): payload is RouterPortParams {
  return typeof payload === 'object' && payload !== null && isOwnPort((payload as { port?: unknown }).port)
}

export function isNetSetNoDelayParams (payload: unknown): payload is NetSetNoDelayParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { id?: unknown }).id === 'string' &&
    typeof (payload as { on?: unknown }).on === 'boolean'
}

export function isNetSetKeepAliveParams (payload: unknown): payload is NetSetKeepAliveParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { id, on, initialDelayMs } = payload as { id?: unknown, on?: unknown, initialDelayMs?: unknown }
  return typeof id === 'string' && typeof on === 'boolean' &&
    (initialDelayMs === undefined ||
      (typeof initialDelayMs === 'number' && Number.isInteger(initialDelayMs) && initialDelayMs >= 0))
}

export function isNetCloseParams (payload: unknown): payload is NetCloseParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { id?: unknown }).id === 'string'
}

export function isNetCancelParams (payload: unknown): payload is NetCancelParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { requestId?: unknown }).requestId === 'string'
}

/** The longest address `orivon.fetch` takes, in characters (`OrivonFetch`'s doc in `contracts/fetch.ts`). */
const FETCH_INPUT_MAX_CHARS = 2048

/**
 * One byte range as HTTP writes it: `bytes=0-99`, `bytes=100-` or `bytes=-500`, each number of at most fifteen digits (below
 * 2^53). The reader sends this text as the request's `range` header as it is given, so nothing outside the grammar, and no
 * control character, may pass this check.
 */
const FETCH_BYTE_RANGE = /^bytes=(?:\d{1,15}-\d{0,15}|-\d{1,15})$/

/** Only `input`, `method` and `range` are read: any other key is ignored, and none of them can name an origin, a tab or a deadline. */
export function isFetchOpenParams (payload: unknown): payload is FetchOpenParams {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return false
  const { input, method, range } = payload as { input?: unknown, method?: unknown, range?: unknown }
  if (typeof input !== 'string' || input.length > FETCH_INPUT_MAX_CHARS) return false
  if (method !== undefined && method !== 'GET' && method !== 'HEAD') return false
  return range === undefined || (typeof range === 'string' && FETCH_BYTE_RANGE.test(range))
}

export function isNetLookupParams (payload: unknown): payload is NetLookupParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { hostname?: unknown }).hostname === 'string'
}

/** `net.resolve`: shape only; which names and types can be asked is the broker's to decide. */
export function isNetResolveParams (payload: unknown): payload is { readonly hostname: string, readonly type: DnsRecordType } {
  if (!isNetLookupParams(payload)) return false
  const { type } = payload as { type?: unknown }
  return typeof type === 'string' || typeof type === 'number'
}

/**
 * `patterns` bounded by `MAX_PATTERNS` (A119) -- the same ceiling a
 * manifest's own declared patterns are held to (`loader/manifest-
 * capabilities.ts`), reused rather than reimplemented (Rule 3) so a caller
 * cannot run `decideGrantRequest`'s subset check against an array sized to
 * cost CPU rather than to ever plausibly be approved.
 */
export function isAppRequestGrantParams (payload: unknown): payload is AppRequestGrantParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { capability, patterns } = payload as { capability?: unknown, patterns?: unknown }
  if (typeof capability !== 'string') return false
  if (patterns === undefined) return true
  return Array.isArray(patterns) && patterns.length <= MAX_PATTERNS &&
    patterns.every((pattern) => typeof pattern === 'string')
}

/**
 * setTimeout's own ceiling. Above it Node clamps the delay to 1ms and warns,
 * so a caller asking for a 2^40ms budget would be answered 'timeout' almost
 * immediately -- the opposite of what it asked for. Rejected as malformed
 * rather than silently reinterpreted in either direction.
 */
const MAX_TIMEOUT_MS = 2_147_483_647

/** Best-effort id for a malformed envelope, so even a rejection can be correlated. */
export function envelopeId (value: unknown): string {
  return typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string'
    ? (value as { id: string }).id
    : ''
}

/** A budget a timer can hold, or `NO_BUDGET` on a method that waits for a person, a wallet or a disk (`mayCarryNoBudget`); no other infinite or oversized number is a budget. */
function isBudget (method: string, timeoutMs: unknown): boolean {
  if (typeof timeoutMs !== 'number') return false
  if (timeoutMs === NO_BUDGET) return mayCarryNoBudget(method)
  return Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= MAX_TIMEOUT_MS
}

const ENVELOPE_KEYS: ReadonlySet<string> = new Set(['id', 'method', 'payload', 'timeoutMs'])
/** Far longer than the ids the page's side makes. */
const MAX_REQUEST_ID_LENGTH = 128

export function isRequestEnvelope (value: unknown): value is RequestEnvelope<unknown> {
  if (typeof value !== 'object' || value === null) return false
  // Kept whole while its call waits (./file-calls.ts), so it holds nothing beside its payload that could be large.
  if (!Object.keys(value).every((key) => ENVELOPE_KEYS.has(key))) return false
  const { id, method, timeoutMs } = value as { id?: unknown, method?: unknown, timeoutMs?: unknown }
  return typeof id === 'string' && id.length <= MAX_REQUEST_ID_LENGTH && typeof method === 'string' && isBudget(method, timeoutMs)
}
