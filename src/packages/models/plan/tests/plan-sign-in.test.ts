import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ISSUER, createPlanAuth, planAuthFetch } from '../../../../../test/integrations/plan-auth-fixture.ts'
import {
  CALLBACK_ORIGIN, PLAN_DIRECT_SCOPE, PLAN_RESOURCE, PLAN_SCOPE, REDIRECT_URI, REGISTRATION_CLIENT,
  beginSignIn, completeSignIn, discover, isCallback, readCallback, refreshTokens, revokeRefreshToken, verifyIdToken
} from '../plan-sign-in.js'
import type { Attempt, Callback, Endpoints, PlanTokens } from '../plan-sign-in.js'

const NOW = 1_800_000_000_000
const HOST = 'urn:ietf:params:oauth:jwk-thumbprint:sha-256:NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs'
const ENDPOINTS: Endpoints = { authorize: `${ISSUER}/api/accounts/authorize`, token: `${ISSUER}/api/accounts/oauth/token`, revocation: `${ISSUER}/api/accounts/oauth/revoke`, jwks: `${ISSUER}/.well-known/jwks.json` }

function service () {
  const auth = createPlanAuth(() => NOW)
  return { auth, fetch: planAuthFetch(auth).fetch }
}

/** What the browser does: opens the page, and is sent back with the code. */
function approve (auth: ReturnType<typeof createPlanAuth>, attempt: Attempt): string {
  return auth.redirectFor(attempt.url)
}

function accepted (callback: Callback): Extract<Callback, { ok: true }> {
  if (!callback.ok) throw new Error(`the callback was refused: ${callback.failure}`)
  return callback
}

describe('the page a sign-in sends the person to', () => {
  it('registers a first sign-in with the dynamic client, the browser as the program and the host id, and asks for the plan scope with PKCE', async () => {
    const attempt = await beginSignIn(ENDPOINTS, HOST)
    const q = new URL(attempt.url).searchParams
    expect(attempt.url.startsWith(ENDPOINTS.authorize)).toBe(true)
    expect(q.get('client_id')).toBe(REGISTRATION_CLIENT)
    expect(q.get('agent_name_hint')).toBe('Orivon')
    expect(q.get('ext_agent_host_id')).toBe(HOST)
    expect(q.get('response_type')).toBe('code')
    expect(q.get('redirect_uri')).toBe('http://127.0.0.1:1455/auth/callback')
    expect(q.get('resource')).toBe(PLAN_RESOURCE)
    expect(q.get('scope')).toBe(PLAN_SCOPE)
    expect(PLAN_SCOPE.split(' ')).toEqual(['openid', 'profile', 'email', 'offline_access', 'resource.invoke', PLAN_DIRECT_SCOPE])
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('code_challenge')).toBe(createHash('sha256').update(attempt.verifier).digest('base64url'))
    expect(q.get('state')).toBe(attempt.state)
    expect(q.get('nonce')).toBe(attempt.nonce)
  })

  it('signs in again as the client the service issued, without registering again', async () => {
    const q = new URL((await beginSignIn(ENDPOINTS, HOST, 'oaiapp_issued')).url).searchParams
    expect(q.get('client_id')).toBe('oaiapp_issued')
    expect(q.has('agent_name_hint')).toBe(false)
  })

  it('makes a fresh state, nonce and verifier for each attempt, and never the same one twice', async () => {
    const a = await beginSignIn(ENDPOINTS, HOST)
    const b = await beginSignIn(ENDPOINTS, HOST)
    expect(new Set([a.state, a.nonce, a.verifier, b.state, b.nonce, b.verifier]).size).toBe(6)
    expect(a.verifier.length).toBeGreaterThanOrEqual(43)
  })

  it('redirects to 127.0.0.1 and never to localhost', async () => {
    expect(REDIRECT_URI).toBe(`${CALLBACK_ORIGIN}/auth/callback`)
    expect(REDIRECT_URI).not.toContain('localhost')
    expect(isCallback(`${CALLBACK_ORIGIN}/auth/callback?code=x`)).toBe(true)
    expect(isCallback('http://localhost:1455/auth/callback?code=x')).toBe(false)
    expect(isCallback(`${CALLBACK_ORIGIN}/callback?code=x`)).toBe(false)
    expect(isCallback('http://127.0.0.1:1456/auth/callback?code=x')).toBe(false)
    expect(isCallback('https://127.0.0.1:1455/auth/callback?code=x')).toBe(false)
    expect(isCallback('not an address')).toBe(false)
  })
})

describe('the answer the browser comes back with', () => {
  it('takes the code and the issued client of a first sign-in when the state is the one sent', async () => {
    const attempt = await beginSignIn(ENDPOINTS, HOST)
    const back = `${REDIRECT_URI}?code=abc&state=${attempt.state}&client_id=oaiapp_issued`
    expect(readCallback(back, attempt)).toEqual({ ok: true, code: 'abc', clientId: 'oaiapp_issued' })
  })

  it('refuses an answer for another state, whatever else it carries', async () => {
    const attempt = await beginSignIn(ENDPOINTS, HOST)
    expect(readCallback(`${REDIRECT_URI}?code=abc&state=other&client_id=oaiapp_issued`, attempt)).toEqual({ ok: false, failure: 'state' })
    expect(readCallback(`${REDIRECT_URI}?code=abc&client_id=oaiapp_issued`, attempt)).toEqual({ ok: false, failure: 'state' })
    expect(readCallback(`${REDIRECT_URI}?error=access_denied&state=other`, attempt)).toEqual({ ok: false, failure: 'state' })
    expect(readCallback('http://127.0.0.1:1455/elsewhere?code=abc&state=' + attempt.state, attempt)).toEqual({ ok: false, failure: 'state' })
  })

  it('treats a first sign-in with no issued client as a registration that did not finish, and never takes the entrypoint as the client', async () => {
    const attempt = await beginSignIn(ENDPOINTS, HOST)
    expect(readCallback(`${REDIRECT_URI}?code=abc&state=${attempt.state}`, attempt)).toEqual({ ok: false, failure: 'registration' })
    expect(readCallback(`${REDIRECT_URI}?code=abc&state=${attempt.state}&client_id=${REGISTRATION_CLIENT}`, attempt)).toEqual({ ok: false, failure: 'registration' })
    expect(readCallback(`${REDIRECT_URI}?code=abc&state=${attempt.state}&client_id=has%20space`, attempt)).toEqual({ ok: false, failure: 'registration' })
  })

  it('keeps the client of a sign-in that is for a known one, and refuses a different client in the answer', async () => {
    const attempt = await beginSignIn(ENDPOINTS, HOST, 'oaiapp_known')
    expect(readCallback(`${REDIRECT_URI}?code=abc&state=${attempt.state}`, attempt)).toEqual({ ok: true, code: 'abc', clientId: 'oaiapp_known' })
    expect(readCallback(`${REDIRECT_URI}?code=abc&state=${attempt.state}&client_id=oaiapp_other`, attempt)).toEqual({ ok: false, failure: 'registration' })
  })

  it('stops without a code when the person declined, and on any other error', async () => {
    const attempt = await beginSignIn(ENDPOINTS, HOST)
    expect(readCallback(`${REDIRECT_URI}?error=access_denied&state=${attempt.state}`, attempt)).toEqual({ ok: false, failure: 'denied' })
    expect(readCallback(`${REDIRECT_URI}?error=server_error&state=${attempt.state}`, attempt)).toEqual({ ok: false, failure: 'rejected' })
    expect(readCallback(`${REDIRECT_URI}?state=${attempt.state}&client_id=oaiapp_issued`, attempt)).toEqual({ ok: false, failure: 'rejected' })
  })
})

describe('the description of the service', () => {
  it('reads the addresses it names, on its own origin', async () => {
    const { fetch } = service()
    expect(await discover(fetch)).toEqual(ENDPOINTS)
  })

  it('does not follow a description that sends the tokens to another origin', async () => {
    const body = JSON.stringify({ issuer: ISSUER, authorization_endpoint: 'https://evil.test/authorize', token_endpoint: 'https://evil.test/token', revocation_endpoint: 'https://evil.test/revoke', jwks_uri: 'https://evil.test/keys' })
    const found = await discover(async () => new Response(body, { status: 200 }))
    expect(found).toEqual({ authorize: ENDPOINTS.authorize, token: ENDPOINTS.token, revocation: undefined, jwks: undefined })
  })

  it('is undefined when the description is another issuer\'s or the service does not answer', async () => {
    expect(await discover(async () => new Response(JSON.stringify({ issuer: 'https://evil.test' }), { status: 200 }))).toBeUndefined()
    expect(await discover(async () => new Response('', { status: 503 }))).toBeUndefined()
    expect(await discover(async () => { throw new Error('offline') })).toBeUndefined()
  })
})

describe('the exchange of a code', () => {
  async function signedIn (grant?: string) {
    const { auth, fetch } = service()
    if (grant !== undefined) auth.grant = grant
    const attempt = await beginSignIn(ENDPOINTS, HOST)
    const callback = accepted(readCallback(approve(auth, attempt), attempt))
    return { auth, fetch, attempt, callback, result: await completeSignIn(fetch, ENDPOINTS, attempt, callback, NOW) }
  }

  it('sends the verifier, the redirect and the resource with the issued client, no secret, and keeps the tokens with the account', async () => {
    const { auth, result } = await signedIn()
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(auth.tokenForms).toHaveLength(1)
    expect(Object.keys(auth.tokenForms[0] ?? {}).sort()).toEqual(['client_id', 'code', 'code_verifier', 'grant_type', 'redirect_uri', 'resource'])
    expect(auth.tokenForms[0]?.['client_id']).toBe('oaiapp_fixture0001')
    expect(auth.authorizations[0]).toMatchObject({ clientId: 'dynamic_agent_client', hostId: HOST, agentNameHint: 'Orivon', redirectUri: REDIRECT_URI })
    expect(result.tokens).toMatchObject({ clientId: 'oaiapp_fixture0001', subject: 'user-fixture-1', access: auth.lastAccess(), refresh: auth.lastRefresh() })
    expect(result.tokens.scopes).toContain(PLAN_DIRECT_SCOPE)
    expect(result.tokens.expiresAt).toBe(NOW + 3600 * 1000 - 3 * 60_000)
  })

  it('does not keep a grant that lacks the scope the plan needs, however valid the identity is', async () => {
    const { result } = await signedIn('openid profile email offline_access resource.invoke')
    expect(result).toEqual({ ok: false, failure: 'scope' })
  })

  it('does not keep a grant whose identity cannot be checked: an unsigned token, a token for another client, or another nonce', async () => {
    const { auth, attempt, callback } = await signedIn()
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const forged = (claims: Record<string, unknown>, key = other.privateKey): string => {
      const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url')
      const body = Buffer.from(JSON.stringify({ iss: ISSUER, aud: callback.clientId, sub: 'x', exp: NOW / 1000 + 3600, nonce: attempt.nonce, ...claims })).toString('base64url')
      return `${head}.${body}.${sign('sha256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`
    }
    const keys = [auth.publicKey]
    const expected = { clientId: callback.clientId, nonce: attempt.nonce, now: NOW }
    expect(await verifyIdToken(forged({}), keys, expected)).toBeUndefined()
    expect(await verifyIdToken(forged({}, auth.privateKey), keys, expected)).toBe('x')
    expect(await verifyIdToken(forged({ aud: 'oaiapp_other' }, auth.privateKey), keys, expected)).toBeUndefined()
    expect(await verifyIdToken(forged({ nonce: 'other' }, auth.privateKey), keys, expected)).toBeUndefined()
    expect(await verifyIdToken(forged({ iss: 'https://evil.test' }, auth.privateKey), keys, expected)).toBeUndefined()
    expect(await verifyIdToken(forged({ exp: NOW / 1000 - 3600 }, auth.privateKey), keys, expected)).toBeUndefined()
    expect(await verifyIdToken(forged({ sub: '' }, auth.privateKey), keys, expected)).toBeUndefined()
    expect(await verifyIdToken('a.b', keys, expected)).toBeUndefined()
  })

  it('checks an identity signed with an elliptic key as with an RSA one', async () => {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const expected = { clientId: 'oaiapp_issued', nonce: 'n', now: NOW }
    const head = Buffer.from(JSON.stringify({ alg: 'ES256' })).toString('base64url')
    const body = Buffer.from(JSON.stringify({ iss: ISSUER, aud: 'oaiapp_issued', sub: 'x', exp: NOW / 1000 + 3600, nonce: 'n' })).toString('base64url')
    const token = `${head}.${body}.${sign('sha256', Buffer.from(`${head}.${body}`), { key: pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    expect(await verifyIdToken(token, [pair.publicKey.export({ format: 'jwk' })], expected)).toBe('x')
    expect(await verifyIdToken(token, [other.publicKey.export({ format: 'jwk' })], expected)).toBeUndefined()
  })

  it('refuses a code the service does not accept, and says the service could not be reached when it is down', async () => {
    const { fetch, attempt, callback } = await signedIn()
    const second = await completeSignIn(fetch, ENDPOINTS, attempt, callback, NOW)
    expect(second).toEqual({ ok: false, failure: 'rejected' })
    expect(await completeSignIn(async () => { throw new Error('offline') }, ENDPOINTS, attempt, callback, NOW)).toEqual({ ok: false, failure: 'unreachable' })
    expect(await completeSignIn(async () => new Response('', { status: 503 }), ENDPOINTS, attempt, callback, NOW)).toEqual({ ok: false, failure: 'unreachable' })
  })
})

describe('the renewal of a sign-in', () => {
  async function tokens (): Promise<{ auth: ReturnType<typeof createPlanAuth>, fetch: ReturnType<typeof service>['fetch'], tokens: PlanTokens }> {
    const { auth, fetch } = service()
    const attempt = await beginSignIn(ENDPOINTS, HOST)
    const result = await completeSignIn(fetch, ENDPOINTS, attempt, accepted(readCallback(approve(auth, attempt), attempt)), NOW)
    if (!result.ok) throw new Error('the sign-in failed')
    return { auth, fetch, tokens: result.tokens }
  }

  it('replaces the access token, the expiry and the refresh token together, and the old refresh token is spent', async () => {
    const { auth, fetch, tokens: before } = await tokens()
    const result = await refreshTokens(fetch, ENDPOINTS, before, NOW + 10_000)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.tokens.access).not.toBe(before.access)
    expect(result.tokens.refresh).not.toBe(before.refresh)
    expect(result.tokens.expiresAt).toBe(NOW + 10_000 + 3600 * 1000 - 3 * 60_000)
    expect(result.tokens.clientId).toBe(before.clientId)
    expect(auth.isLive(before.refresh)).toBe(false)
    expect(auth.isLive(result.tokens.refresh)).toBe(true)
    expect(auth.tokenForms.at(-1)).toEqual({ grant_type: 'refresh_token', client_id: before.clientId, refresh_token: before.refresh, resource: PLAN_RESOURCE })
  })

  it('signs the person out only when the service says the refresh token can never be used again', async () => {
    const { auth, fetch, tokens: before } = await tokens()
    auth.refresh = 'spent'
    expect(await refreshTokens(fetch, ENDPOINTS, before, NOW)).toEqual({ ok: false, failure: 'signed-out' })
    auth.refresh = 'down'
    expect(await refreshTokens(fetch, ENDPOINTS, before, NOW)).toEqual({ ok: false, failure: 'unreachable' })
    expect(await refreshTokens(async () => { throw new Error('offline') }, ENDPOINTS, before, NOW)).toEqual({ ok: false, failure: 'unreachable' })
    for (const error of ['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused', 'invalid_client']) {
      expect(await refreshTokens(async () => new Response(JSON.stringify({ error }), { status: 400 }), ENDPOINTS, before, NOW), error).toEqual({ ok: false, failure: 'signed-out' })
    }
    expect(await refreshTokens(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 503 }), ENDPOINTS, before, NOW)).toEqual({ ok: false, failure: 'unreachable' })
  })

  it('does not keep a refresh that came back without the plan scope', async () => {
    const { auth, fetch, tokens: before } = await tokens()
    auth.grant = 'openid profile email offline_access resource.invoke'
    expect(await refreshTokens(fetch, ENDPOINTS, before, NOW)).toEqual({ ok: false, failure: 'signed-out' })
  })
})

describe('the revocation of a sign-in', () => {
  it('revokes the refresh token at the endpoint the description names', async () => {
    const { auth, fetch } = service()
    expect(await revokeRefreshToken(fetch, ENDPOINTS, { clientId: 'oaiapp_fixture0001', refresh: 'refresh-token' })).toBe(true)
    expect(auth.revoked).toEqual(['refresh-token'])
  })

  it('says so when it could not: no endpoint, an offline service or a refusal', async () => {
    const tokens = { clientId: 'oaiapp_fixture0001', refresh: 'refresh-token' }
    expect(await revokeRefreshToken(async () => new Response('{}', { status: 200 }), { ...ENDPOINTS, revocation: undefined }, tokens)).toBe(false)
    expect(await revokeRefreshToken(async () => { throw new Error('offline') }, ENDPOINTS, tokens)).toBe(false)
    expect(await revokeRefreshToken(async () => new Response('{}', { status: 400 }), ENDPOINTS, tokens)).toBe(false)
  })
})
