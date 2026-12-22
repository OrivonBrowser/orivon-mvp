// Sign in with ChatGPT, as OpenAI's open-source flow for a program on the person's own computer describes it: a first registration with the
// dynamic client, PKCE, a loopback redirect, a code exchange that must carry the scope the plan needs, a refresh that replaces the refresh
// token, and a revocation. Plain TypeScript over the `fetch` it is given (held to OpenAI's sign-in origin): where the redirect is read belongs
// to `plan-redirect.ts`.
import type { LibraryFetch } from '../../../main/standards/model-providers/guarded-fetch.js'
import { b64url, fromB64url, randomBytes, sameText, sha256, utf8 } from './plan-encoding.js'

export const OPENAI_ISSUER = 'https://auth.openai.com'
/** The sign-in service's own description of itself: where to authorize, exchange, revoke and read its keys. */
export const DISCOVERY_URL = `${OPENAI_ISSUER}/.well-known/openid-configuration`
/** The one registration entrypoint: it names a first sign-in and is never the client id to save or to exchange a code with. */
export const REGISTRATION_CLIENT = 'dynamic_agent_client'
export const PLAN_RESOURCE = 'https://api.openai.com/v1'
/** The scope a plan can be used with. A grant that lacks it is not used, however valid the rest of it is. */
export const PLAN_DIRECT_SCOPE = 'chatgpt.tokens.use.direct'
export const PLAN_SCOPE = `openid profile email offline_access resource.invoke ${PLAN_DIRECT_SCOPE}`
/** Where the browser is sent back. Only the port may vary, and `localhost` is never accepted in its place. */
export const CALLBACK_ORIGIN = 'http://127.0.0.1:1455'
export const CALLBACK_PATH = '/auth/callback'
export const REDIRECT_URI = `${CALLBACK_ORIGIN}${CALLBACK_PATH}`
/** The browser's name, told to the sign-in page as the name of the program asking. */
export const AGENT_NAME = 'Orivon'

const DEFAULT_AUTHORIZE = `${OPENAI_ISSUER}/api/accounts/authorize`
const DEFAULT_TOKEN = `${OPENAI_ISSUER}/api/accounts/oauth/token`
/** A token is renewed this long before it expires, so a request never starts with one about to. */
export const EXPIRY_MARGIN_MS = 3 * 60_000
const CLOCK_SKEW_MS = 60_000
const MAX_BODY = 64 * 1024
const ISSUED_CLIENT = /^[A-Za-z0-9._-]{1,128}$/

/** The addresses of the sign-in service, every one on its own origin. */
export interface Endpoints {
  readonly authorize: string
  readonly token: string
  readonly revocation: string | undefined
  readonly jwks: string | undefined
}

/** One sign-in attempt: what the page is sent with, and what the answer must match. */
export interface Attempt {
  readonly url: string
  readonly state: string
  readonly nonce: string
  readonly verifier: string
  /** The client the code is exchanged for: the registration entrypoint until the service has issued one. */
  readonly clientId: string
  readonly firstSignIn: boolean
}

export interface PlanTokens {
  /** The client the service issued for this person and this browser. */
  readonly clientId: string
  /** The account, as the signed identity names it. */
  readonly subject: string
  readonly access: string
  readonly refresh: string
  /** Milliseconds since the epoch, with the margin already taken off. */
  readonly expiresAt: number
  readonly scopes: readonly string[]
}

export type SignInFailure = 'cancelled' | 'busy' | 'port' | 'listen' | 'denied' | 'state' | 'registration' | 'scope' | 'identity' | 'rejected' | 'unreachable'

/** Why a sign-in did not complete, in words the person is told. Never the service's own. */
export const SIGN_IN_WORDS: Readonly<Record<SignInFailure, string>> = {
  cancelled: 'the sign-in was closed before it finished',
  busy: 'another sign-in is open',
  port: 'another program on this computer is using port 1455, which the sign-in needs',
  listen: 'this computer did not let the sign-in wait for its answer',
  denied: 'the sign-in was not allowed',
  state: 'the answer did not belong to this sign-in',
  registration: 'the sign-in did not give this browser an identity',
  scope: 'the sign-in did not allow the use of the ChatGPT plan',
  identity: 'the sign-in could not be checked',
  rejected: 'the sign-in service refused the sign-in',
  unreachable: 'the sign-in service could not be reached'
}

export type SignInResult = { readonly ok: true, readonly tokens: PlanTokens } | { readonly ok: false, readonly failure: SignInFailure }

export type RefreshResult =
  | { readonly ok: true, readonly tokens: PlanTokens }
  /** The refresh token is spent, revoked or unknown: only a new sign-in helps. */
  | { readonly ok: false, readonly failure: 'signed-out' }
  /** The service could not be asked or did not answer: the tokens are kept and the next call tries again. */
  | { readonly ok: false, readonly failure: 'unreachable' }

/** `https` on the sign-in origin and nowhere else: a description of the service cannot move the tokens elsewhere. */
function onIssuer (value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.origin === OPENAI_ISSUER && url.username === '' && url.password === '' ? url.href : undefined
  } catch {
    return undefined
  }
}

async function readJson (response: Response): Promise<Record<string, unknown> | undefined> {
  try {
    const text = (await response.text()).slice(0, MAX_BODY)
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** Where to authorize, exchange, revoke and read keys: from the service's description, defaulting only the two the flow documents. */
export async function discover (fetch: LibraryFetch, signal?: AbortSignal): Promise<Endpoints | undefined> {
  try {
    const response = await fetch(DISCOVERY_URL, { headers: { accept: 'application/json' }, ...(signal === undefined ? {} : { signal }) })
    const body = response.ok ? await readJson(response) : undefined
    if (body === undefined || (typeof body['issuer'] === 'string' && body['issuer'].replace(/\/+$/, '') !== OPENAI_ISSUER)) return undefined
    return {
      authorize: onIssuer(body['authorization_endpoint']) ?? DEFAULT_AUTHORIZE,
      token: onIssuer(body['token_endpoint']) ?? DEFAULT_TOKEN,
      revocation: onIssuer(body['revocation_endpoint']),
      jwks: onIssuer(body['jwks_uri'])
    }
  } catch {
    return undefined
  }
}

/**
 * The page the person signs in on, and what its answer must match. `clientId` is the one the service issued before, or absent for a first
 * sign-in, which registers through the entrypoint. A fresh `state`, `nonce` and verifier for each attempt.
 */
export async function beginSignIn (endpoints: Endpoints, hostId: string, clientId?: string, random: (bytes: number) => Uint8Array = randomBytes): Promise<Attempt> {
  const state = b64url(random(32))
  const nonce = b64url(random(32))
  const verifier = b64url(random(32))
  const client = clientId ?? REGISTRATION_CLIENT
  const first = clientId === undefined
  const url = new URL(endpoints.authorize)
  url.search = new URLSearchParams({
    client_id: client,
    ...(first ? { agent_name_hint: AGENT_NAME } : {}),
    ext_agent_host_id: hostId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    resource: PLAN_RESOURCE,
    scope: PLAN_SCOPE,
    state,
    nonce,
    code_challenge: b64url(await sha256(verifier)),
    code_challenge_method: 'S256'
  }).toString()
  return { url: url.href, state, nonce, verifier, clientId: client, firstSignIn: first }
}

/** Whether `address` is the redirect: this origin and this path exactly, whatever it carries after. */
export function isCallback (address: string): boolean {
  try {
    const url = new URL(address)
    return url.origin === CALLBACK_ORIGIN && url.pathname === CALLBACK_PATH
  } catch {
    return false
  }
}

export type Callback = { readonly ok: true, readonly code: string, readonly clientId: string } | { readonly ok: false, readonly failure: SignInFailure }

/** What the redirect carried: the state is checked before anything else is believed, and a first sign-in must bring the client the service issued. */
export function readCallback (address: string, attempt: Attempt): Callback {
  if (!isCallback(address)) return { ok: false, failure: 'state' }
  const { searchParams } = new URL(address)
  const state = searchParams.get('state')
  if (state === null || !sameText(state, attempt.state)) return { ok: false, failure: 'state' }
  const error = searchParams.get('error')
  if (error !== null) return { ok: false, failure: error === 'access_denied' ? 'denied' : 'rejected' }
  const code = searchParams.get('code')
  if (code === null || code === '') return { ok: false, failure: 'rejected' }
  const issued = searchParams.get('client_id')
  if (attempt.firstSignIn) {
    if (issued === null || issued === REGISTRATION_CLIENT || !ISSUED_CLIENT.test(issued)) return { ok: false, failure: 'registration' }
    return { ok: true, code, clientId: issued }
  }
  if (issued !== null && issued !== attempt.clientId) return { ok: false, failure: 'registration' }
  return { ok: true, code, clientId: attempt.clientId }
}

function bearsToken (body: Record<string, unknown>, field: string): string | undefined {
  const value = body[field]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function scopesOf (body: Record<string, unknown>): readonly string[] | undefined {
  const scope = bearsToken(body, 'scope')
  return scope === undefined ? undefined : scope.trim().split(/\s+/)
}

const expiryOf = (body: Record<string, unknown>, now: number): number | undefined => {
  const seconds = body['expires_in']
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? now + seconds * 1000 - EXPIRY_MARGIN_MS : undefined
}

async function postForm (fetch: LibraryFetch, url: string, form: Record<string, string>, signal?: AbortSignal): Promise<{ readonly status: number, readonly body: Record<string, unknown> | undefined } | undefined> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      ...(signal === undefined ? {} : { signal })
    })
    return { status: response.status, body: await readJson(response) }
  } catch {
    return undefined
  }
}

function decodePart (part: string | undefined): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(fromB64url(part ?? '')))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** A key as the service publishes it: a JWK that may name itself. */
export type PublishedKey = JsonWebKey & { readonly kid?: string }

/** Whether `signature` over `signed` is this key's. Only the public members of the JWK are imported, whatever else the service writes on it. */
async function signedBy (jwk: PublishedKey, alg: 'RS256' | 'ES256', signed: Uint8Array<ArrayBuffer>, signature: Uint8Array<ArrayBuffer>): Promise<boolean> {
  try {
    const [publicKey, importAs, verifyAs] = alg === 'RS256'
      ? [{ kty: 'RSA', n: jwk.n, e: jwk.e } as JsonWebKey, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, { name: 'RSASSA-PKCS1-v1_5' }]
      : [{ kty: 'EC', crv: jwk.crv, x: jwk.x, y: jwk.y } as JsonWebKey, { name: 'ECDSA', namedCurve: 'P-256' }, { name: 'ECDSA', hash: 'SHA-256' }]
    const key = await crypto.subtle.importKey('jwk', publicKey, importAs, false, ['verify'])
    return await crypto.subtle.verify(verifyAs, key, signature, signed)
  } catch {
    return false
  }
}

export interface IdentityExpectation {
  readonly clientId: string
  readonly nonce: string
  readonly now: number
}

/**
 * The account an ID token names, or undefined when its signature does not verify against the service's published keys, or its issuer, audience,
 * expiry or nonce is not what this attempt expects. A valid ID token alone never lets a plan be used; the scope decides that.
 */
export async function verifyIdToken (token: string, keys: readonly PublishedKey[], expected: IdentityExpectation): Promise<string | undefined> {
  const [head, body, signature, extra] = token.split('.')
  if (head === undefined || body === undefined || signature === undefined || extra !== undefined) return undefined
  const header = decodePart(head)
  const claims = decodePart(body)
  if (header === undefined || claims === undefined) return undefined
  const alg = header['alg']
  if (alg !== 'RS256' && alg !== 'ES256') return undefined
  const candidates = keys.filter((key) => (alg === 'RS256' ? key.kty === 'RSA' : key.kty === 'EC') && (typeof header['kid'] !== 'string' || key.kid === undefined || key.kid === header['kid']))
  const signed = utf8(`${head}.${body}`)
  let raw: Uint8Array<ArrayBuffer>
  try {
    raw = fromB64url(signature)
  } catch {
    return undefined
  }
  let verified = false
  for (const jwk of candidates) verified = verified || await signedBy(jwk, alg, signed, raw)
  if (!verified) return undefined
  const audience = claims['aud']
  const audiences = Array.isArray(audience) ? audience : [audience]
  const { sub, exp, nonce, iss } = claims
  if (typeof iss !== 'string' || iss.replace(/\/+$/, '') !== OPENAI_ISSUER) return undefined
  if (!audiences.includes(expected.clientId)) return undefined
  if (typeof exp !== 'number' || exp * 1000 + CLOCK_SKEW_MS < expected.now) return undefined
  if (typeof nonce !== 'string' || !sameText(nonce, expected.nonce)) return undefined
  return typeof sub === 'string' && sub !== '' ? sub : undefined
}

async function publishedKeys (fetch: LibraryFetch, endpoints: Endpoints, signal?: AbortSignal): Promise<readonly PublishedKey[]> {
  if (endpoints.jwks === undefined) return []
  try {
    const response = await fetch(endpoints.jwks, { headers: { accept: 'application/json' }, ...(signal === undefined ? {} : { signal }) })
    const keys = response.ok ? (await readJson(response))?.['keys'] : undefined
    return Array.isArray(keys) ? keys.filter((key): key is PublishedKey => typeof key === 'object' && key !== null) : []
  } catch {
    return []
  }
}

/** Exchanges the code of a sign-in for tokens, and keeps them only when the identity checks and the plan's scope is among those granted. */
export async function completeSignIn (fetch: LibraryFetch, endpoints: Endpoints, attempt: Attempt, callback: Extract<Callback, { ok: true }>, now: number, signal?: AbortSignal): Promise<SignInResult> {
  const answer = await postForm(fetch, endpoints.token, {
    grant_type: 'authorization_code',
    client_id: callback.clientId,
    code: callback.code,
    code_verifier: attempt.verifier,
    redirect_uri: REDIRECT_URI,
    resource: PLAN_RESOURCE
  }, signal)
  if (answer === undefined || answer.status >= 500) return { ok: false, failure: 'unreachable' }
  const { body } = answer
  if (answer.status !== 200 || body === undefined) return { ok: false, failure: 'rejected' }
  const access = bearsToken(body, 'access_token')
  const refresh = bearsToken(body, 'refresh_token')
  const idToken = bearsToken(body, 'id_token')
  const scopes = scopesOf(body)
  const expiresAt = expiryOf(body, now)
  if (access === undefined || refresh === undefined || idToken === undefined || scopes === undefined || expiresAt === undefined) return { ok: false, failure: 'rejected' }
  const subject = await verifyIdToken(idToken, await publishedKeys(fetch, endpoints, signal), { clientId: callback.clientId, nonce: attempt.nonce, now })
  if (subject === undefined) return { ok: false, failure: 'identity' }
  if (!scopes.includes(PLAN_DIRECT_SCOPE)) return { ok: false, failure: 'scope' }
  return { ok: true, tokens: { clientId: callback.clientId, subject, access, refresh, expiresAt, scopes } }
}

/** The codes with which the service says a refresh token can never be used again. */
const SPENT = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused', 'invalid_client'])

/**
 * A refresh: the access token, its expiry, its scopes and the replacement refresh token all change together. Only a code that says the token is
 * spent signs the person out; a service that is down, slow or busy never does.
 */
export async function refreshTokens (fetch: LibraryFetch, endpoints: Endpoints, tokens: PlanTokens, now: number, signal?: AbortSignal): Promise<RefreshResult> {
  const answer = await postForm(fetch, endpoints.token, { grant_type: 'refresh_token', client_id: tokens.clientId, refresh_token: tokens.refresh, resource: PLAN_RESOURCE }, signal)
  if (answer === undefined) return { ok: false, failure: 'unreachable' }
  const { status, body } = answer
  if (status !== 200) {
    const code = body === undefined ? undefined : bearsToken(body, 'error')
    return code !== undefined && SPENT.has(code) && status < 500 ? { ok: false, failure: 'signed-out' } : { ok: false, failure: 'unreachable' }
  }
  const access = body === undefined ? undefined : bearsToken(body, 'access_token')
  const refresh = body === undefined ? undefined : bearsToken(body, 'refresh_token')
  const expiresAt = body === undefined ? undefined : expiryOf(body, now)
  if (body === undefined || access === undefined || refresh === undefined || expiresAt === undefined) return { ok: false, failure: 'unreachable' }
  const scopes = scopesOf(body) ?? tokens.scopes
  if (!scopes.includes(PLAN_DIRECT_SCOPE)) return { ok: false, failure: 'signed-out' }
  return { ok: true, tokens: { ...tokens, access, refresh, expiresAt, scopes } }
}

/** Revokes a refresh token at the service's revocation endpoint. True when the service accepted it. */
export async function revokeRefreshToken (fetch: LibraryFetch, endpoints: Endpoints, tokens: Pick<PlanTokens, 'clientId' | 'refresh'>, signal?: AbortSignal): Promise<boolean> {
  if (endpoints.revocation === undefined) return false
  const answer = await postForm(fetch, endpoints.revocation, { token: tokens.refresh, token_type_hint: 'refresh_token', client_id: tokens.clientId }, signal)
  return answer !== undefined && answer.status >= 200 && answer.status < 300
}
