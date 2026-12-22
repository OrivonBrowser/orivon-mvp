import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ISSUER, createPlanAuth, planAuthFetch } from '../../../../../test/integrations/plan-auth-fixture.ts'
import { createFakeKeyring } from '../../../passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../keyring/credential-vault.js'
import type { CredentialVault } from '../../../keyring/credential-vault.js'
import { failureKindOf } from '../failure-kinds.js'
import { beginSignIn, completeSignIn, readCallback } from '../plan-sign-in.js'
import type { Endpoints, PlanTokens } from '../plan-sign-in.js'
import { createPlanSessions } from '../plan-sessions.js'

const ID = 'model-0123456789ab'
const START = 1_800_000_000_000
const ENDPOINTS: Endpoints = { authorize: `${ISSUER}/api/accounts/authorize`, token: `${ISSUER}/api/accounts/oauth/token`, revocation: `${ISSUER}/api/accounts/oauth/revoke`, jwks: `${ISSUER}/.well-known/jwks.json` }

let dir: string
let vault: CredentialVault
let clock = START

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-plan-sessions-'))
  vault = createCredentialVault({ path: join(dir, 'model-credentials.json'), storage: createFakeKeyring() })
  clock = START
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

async function signedIn (latencyMs?: number) {
  const auth = createPlanAuth(() => clock)
  const wire = planAuthFetch(auth, latencyMs === undefined ? {} : { latencyMs })
  const attempt = beginSignIn(ENDPOINTS, 'urn:host')
  const callback = readCallback(auth.redirectFor(attempt.url), attempt)
  if (!callback.ok) throw new Error('refused')
  const result = await completeSignIn(wire.fetch, ENDPOINTS, attempt, callback, clock)
  if (!result.ok) throw new Error('failed')
  const sessions = createPlanSessions({ vault, fetch: wire.fetch, now: () => clock })
  await sessions.keep(ID, result.tokens)
  return { auth, wire, sessions, tokens: result.tokens }
}

const kind = async (call: Promise<unknown>): Promise<string | undefined> => await call.then(() => undefined, (error: unknown) => failureKindOf(error))

describe('the sign-in of a connection', () => {
  it('keeps the tokens in the vault as ciphertext and hands the provider the current access token', async () => {
    const { sessions, tokens } = await signedIn()
    expect(await sessions.accessFor(ID)).toBe(tokens.access)
    const onDisk = readFileSync(join(dir, 'model-credentials.json'), 'utf8')
    expect(onDisk).not.toContain(tokens.access)
    expect(onDisk).not.toContain(tokens.refresh)
    expect(await sessions.signedIn(ID)).toBe(true)
    expect(await sessions.clientIdOf(ID)).toBe(tokens.clientId)
  })

  it('reads the tokens back in the next run, with no request to the service', async () => {
    const { auth, wire, tokens } = await signedIn()
    const next = createPlanSessions({ vault: createCredentialVault({ path: join(dir, 'model-credentials.json'), storage: createFakeKeyring() }), fetch: wire.fetch, now: () => clock })
    expect(await next.accessFor(ID)).toBe(tokens.access)
    expect(auth.refreshes.asked).toBe(0)
  })

  it('renews an access token that is about to expire, and keeps the replacement refresh token', async () => {
    const { auth, sessions, tokens } = await signedIn()
    clock = tokens.expiresAt + 1
    const renewed = await sessions.accessFor(ID)
    expect(renewed).not.toBe(tokens.access)
    expect(renewed).toBe(auth.lastAccess())
    const next = createPlanSessions({ vault: createCredentialVault({ path: join(dir, 'model-credentials.json'), storage: createFakeKeyring() }), fetch: planAuthFetch(auth).fetch, now: () => clock })
    expect(await next.accessFor(ID)).toBe(renewed)
    expect(auth.isLive(auth.lastRefresh())).toBe(true)
    expect(auth.refreshes.asked).toBe(1)
  })

  it('makes one renewal for any number of callers at once, so a rotating refresh token is never raced', async () => {
    const { auth, wire, sessions, tokens } = await signedIn(20)
    clock = tokens.expiresAt + 1
    const answers = await Promise.all([sessions.accessFor(ID), sessions.accessFor(ID), sessions.renew(ID, tokens.access), sessions.accessFor(ID)])
    expect(new Set(answers).size).toBe(1)
    expect(answers[0]).toBe(auth.lastAccess())
    expect(auth.refreshes.asked).toBe(1)
    expect(wire.open.peak).toBeLessThanOrEqual(1)
  })

  it('renews after the service refused an access token, unless another renewal has already replaced it', async () => {
    const { auth, sessions, tokens } = await signedIn()
    const renewed = await sessions.renew(ID, tokens.access)
    expect(renewed).not.toBe(tokens.access)
    expect(auth.refreshes.asked).toBe(1)
    expect(await sessions.renew(ID, tokens.access)).toBe(renewed)
    expect(auth.refreshes.asked).toBe(1)
  })

  it('goes on with the replacement refresh token for this run when the vault cannot keep it, rather than losing the sign-in', async () => {
    const { auth, wire, tokens } = await signedIn()
    const failing: CredentialVault = { ...vault, put: async () => await Promise.resolve(false), get: vault.get, remove: vault.remove, has: vault.has, persistent: vault.persistent }
    const sessions = createPlanSessions({ vault: failing, fetch: wire.fetch, now: () => clock })
    clock = tokens.expiresAt + 1
    const first = await sessions.accessFor(ID)
    clock = clock + 3_600_000
    const second = await sessions.accessFor(ID)
    expect(second).not.toBe(first)
    expect(auth.refreshes.asked).toBe(2)
  })
})

describe('a renewal that fails', () => {
  it('signs the connection out when the service says the refresh token is spent: needs sign-in, the client kept for the next one, no tokens left', async () => {
    const { auth, sessions, tokens } = await signedIn()
    auth.refresh = 'spent'
    clock = tokens.expiresAt + 1
    expect(await kind(sessions.accessFor(ID))).toBe('auth')
    expect(await sessions.signedIn(ID)).toBe(false)
    expect(await sessions.clientIdOf(ID)).toBe(tokens.clientId)
    expect(vault.has(ID)).toBe(true)
    expect(await kind(sessions.accessFor(ID))).toBe('auth')
    expect(auth.refreshes.asked).toBe(1)
    const raw = await vault.get(ID)
    expect(raw).not.toContain(tokens.refresh)
    expect(raw).not.toContain(tokens.access)
  })

  it('keeps the sign-in when the service is down, and is a failure of the connection, never of the sign-in', async () => {
    const { auth, sessions, tokens } = await signedIn()
    auth.refresh = 'down'
    clock = tokens.expiresAt + 1
    expect(await kind(sessions.accessFor(ID))).toBe('connection')
    expect(await sessions.signedIn(ID)).toBe(true)
    auth.refresh = 'ok'
    expect(await sessions.accessFor(ID)).toBe(auth.lastAccess())
  })

  it('is a sign-in that is needed, not a crash, for a connection that has no record', async () => {
    const { sessions } = await signedIn()
    expect(await kind(sessions.accessFor('model-ffffffffffff'))).toBe('auth')
    expect(await sessions.signedIn('model-ffffffffffff')).toBe(false)
  })
})

describe('the removal of a connection', () => {
  it('revokes the refresh token at the service the description names', async () => {
    const { auth, sessions, tokens } = await signedIn()
    expect(await sessions.revoke(ID)).toBe(true)
    expect(auth.revoked).toEqual([tokens.refresh])
    expect(auth.isLive(tokens.refresh)).toBe(false)
  })

  it('revokes the latest refresh token, after a renewal that was running', async () => {
    const { auth, sessions, tokens } = await signedIn(20)
    clock = tokens.expiresAt + 1
    const renewing = sessions.accessFor(ID)
    const revoked = sessions.revoke(ID)
    await renewing
    expect(await revoked).toBe(true)
    expect(auth.revoked).toEqual([auth.lastRefresh()])
    expect(auth.revoked[0]).not.toBe(tokens.refresh)
  })

  it('says so when the service could not be reached, and has nothing to revoke for a connection that was signed out', async () => {
    const { auth, sessions, tokens } = await signedIn()
    const offline = createPlanSessions({ vault, fetch: async () => { throw new Error('offline') }, now: () => clock })
    expect(await offline.revoke(ID)).toBe(false)
    auth.refresh = 'spent'
    clock = tokens.expiresAt + 1
    await kind(sessions.accessFor(ID))
    expect(await sessions.revoke(ID)).toBe(true)
    expect(auth.revoked).toEqual([])
  })
})
