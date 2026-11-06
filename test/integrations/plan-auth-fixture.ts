// A stand-in for the sign-in service of the ChatGPT plan, for the unit tests and the specs of the connection: its description, the page that sends
// the browser back, the exchange of a code, the refresh that replaces the refresh token, the revocation and the keys that sign the identity. It
// checks each request the way the real flow is documented to (PKCE, the redirect, the resource, the scope asked, a refresh token used once), keeps
// what it was asked, and can be told to fail. It answers as a function of the request, so a test calls it without a socket and a spec puts a server
// in front of it (`plan-auth-server.ts`).
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import type { JsonWebKey, KeyObject } from 'node:crypto'

export const ISSUER = 'https://auth.openai.com'
export const SUBJECT = 'user-fixture-1'

export interface FixtureResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

export interface FixtureRequest {
  readonly method: string
  readonly url: string
  readonly body?: string
}

export interface AuthorizeSeen {
  readonly clientId: string
  readonly hostId: string
  readonly agentNameHint: string | undefined
  readonly redirectUri: string
  readonly resource: string
  readonly scope: string
  readonly challengeMethod: string
}

export interface PlanAuth {
  handle (request: FixtureRequest): FixtureResponse
  /** The forms of each request to the token endpoint, as the service read them. */
  readonly tokenForms: Array<Record<string, string>>
  readonly authorizations: AuthorizeSeen[]
  readonly revoked: string[]
  /** How many refreshes were asked. */
  readonly refreshes: { asked: number }
  /** What the next code exchange grants (`scope` of the token response). */
  grant: string
  /** `spent` answers every refresh with `invalid_grant`; `down` answers 503. */
  refresh: 'ok' | 'spent' | 'down'
  /** Seconds of life the access tokens are given. */
  expiresIn: number
  /** The `client_id` the callback of the next first sign-in carries. */
  issuedClient: string
  /** The access token last issued, and the refresh token a sign-in or refresh last issued. */
  lastAccess (): string
  lastRefresh (): string
  /** Whether the service holds this refresh token as the live one. */
  isLive (refresh: string): boolean
  /** The address the browser is sent back to after the person approves: the redirect the attempt named, with the code. */
  redirectFor (authorizeUrl: string): string
}

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

export function createPlanAuth (now: () => number = Date.now): PlanAuth & { readonly publicKey: JsonWebKey, readonly privateKey: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
  const codes = new Map<string, { clientId: string, challenge: string, nonce: string, redirect: string, scope: string }>()
  const live = new Set<string>()
  let sequence = 0
  let access = ''
  let refreshToken = ''

  const json = (status: number, body: unknown): FixtureResponse => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  function idToken (clientId: string, nonce: string): string {
    const head = b64({ alg: 'RS256', typ: 'JWT', kid: 'k1' })
    const body = b64({ iss: ISSUER, aud: clientId, sub: SUBJECT, iat: Math.floor(now() / 1000), exp: Math.floor(now() / 1000) + 3600, nonce })
    return `${head}.${body}.${sign('sha256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`
  }

  function issue (clientId: string, scope: string, nonce: string | undefined): Record<string, unknown> {
    sequence += 1
    access = `access-${String(sequence)}-${'a'.repeat(40)}`
    refreshToken = `refresh-${String(sequence)}-${'r'.repeat(40)}`
    live.add(refreshToken)
    return { access_token: access, refresh_token: refreshToken, token_type: 'Bearer', expires_in: auth.expiresIn, scope, ...(nonce === undefined ? {} : { id_token: idToken(clientId, nonce) }) }
  }

  const auth: PlanAuth & { publicKey: JsonWebKey, privateKey: KeyObject } = {
    publicKey: jwk,
    privateKey,
    tokenForms: [],
    authorizations: [],
    revoked: [],
    refreshes: { asked: 0 },
    grant: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
    refresh: 'ok',
    expiresIn: 3600,
    issuedClient: 'oaiapp_fixture0001',
    lastAccess: () => access,
    lastRefresh: () => refreshToken,
    isLive: (token) => live.has(token),
    redirectFor (authorizeUrl) {
      const url = new URL(authorizeUrl)
      const q = url.searchParams
      const clientId = q.get('client_id') === 'dynamic_agent_client' ? auth.issuedClient : q.get('client_id') ?? ''
      auth.authorizations.push({ clientId: q.get('client_id') ?? '', hostId: q.get('ext_agent_host_id') ?? '', agentNameHint: q.get('agent_name_hint') ?? undefined, redirectUri: q.get('redirect_uri') ?? '', resource: q.get('resource') ?? '', scope: q.get('scope') ?? '', challengeMethod: q.get('code_challenge_method') ?? '' })
      const code = `code-${String((sequence += 1))}`
      codes.set(code, { clientId, challenge: q.get('code_challenge') ?? '', nonce: q.get('nonce') ?? '', redirect: q.get('redirect_uri') ?? '', scope: auth.grant })
      const back = new URL(q.get('redirect_uri') ?? '')
      back.search = new URLSearchParams({ code, state: q.get('state') ?? '', ...(q.get('client_id') === 'dynamic_agent_client' ? { client_id: clientId } : {}) }).toString()
      return back.href
    },
    handle ({ method, url, body = '' }) {
      const { pathname } = new URL(url)
      if (pathname === '/.well-known/openid-configuration') {
        return json(200, { issuer: ISSUER, authorization_endpoint: `${ISSUER}/api/accounts/authorize`, token_endpoint: `${ISSUER}/api/accounts/oauth/token`, revocation_endpoint: `${ISSUER}/api/accounts/oauth/revoke`, jwks_uri: `${ISSUER}/.well-known/jwks.json` })
      }
      if (pathname === '/.well-known/jwks.json') return json(200, { keys: [jwk] })
      if (pathname === '/api/accounts/authorize' && method === 'GET') {
        return { status: 302, headers: { location: auth.redirectFor(url) }, body: '' }
      }
      const form = Object.fromEntries(new URLSearchParams(body)) as Record<string, string>
      if (pathname === '/api/accounts/oauth/revoke' && method === 'POST') {
        auth.revoked.push(form['token'] ?? '')
        live.delete(form['token'] ?? '')
        return json(200, {})
      }
      if (pathname !== '/api/accounts/oauth/token' || method !== 'POST') return json(404, { error: 'not_found' })
      auth.tokenForms.push(form)
      if (form['grant_type'] === 'authorization_code') {
        const held = codes.get(form['code'] ?? '')
        codes.delete(form['code'] ?? '')
        const challenge = createHash('sha256').update(form['code_verifier'] ?? '').digest('base64url')
        if (held === undefined || held.clientId !== form['client_id'] || held.challenge !== challenge || held.redirect !== form['redirect_uri'] || form['resource'] !== 'https://api.openai.com/v1') return json(400, { error: 'invalid_grant' })
        return json(200, issue(held.clientId, held.scope, held.nonce))
      }
      if (form['grant_type'] === 'refresh_token') {
        auth.refreshes.asked += 1
        if (auth.refresh === 'down') return json(503, { error: 'temporarily_unavailable' })
        if (auth.refresh === 'spent' || !live.has(form['refresh_token'] ?? '')) return json(400, { error: 'invalid_grant' })
        live.delete(form['refresh_token'] ?? '')
        return json(200, issue(form['client_id'] ?? '', auth.grant, undefined))
      }
      return json(400, { error: 'unsupported_grant_type' })
    }
  }
  return auth
}

/** A `fetch` that answers as the service does, for the unit tests. `latencyMs` holds each answer back, and `peak` counts the requests of one kind that were open at once. */
export function planAuthFetch (auth: PlanAuth, options: { readonly latencyMs?: number } = {}): { readonly fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>, readonly open: { peak: number, now: number } } {
  const open = { peak: 0, now: 0 }
  return {
    open,
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const body = typeof init?.body === 'string' ? init.body : ''
      open.now += 1
      open.peak = Math.max(open.peak, open.now)
      try {
        if (options.latencyMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.latencyMs))
        const answer = auth.handle({ method: init?.method ?? 'GET', url, body })
        return new Response(answer.status === 302 ? null : answer.body, { status: answer.status, headers: answer.headers })
      } finally {
        open.now -= 1
      }
    }
  }
}
