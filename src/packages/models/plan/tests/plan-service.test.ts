// The ChatGPT plan as a connection of the package's service, over the real sign-in: connecting it, signing it in again as the same account, what a removal does at the service, and what the report and the
// package's page are told.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPlanAuth, planAuthFetch } from '../../../../../test/integrations/plan-auth-fixture.ts'
import { FAILURE_WORDS } from '../../../../standards/llm/failure-words.js'
import { createConnectionStore } from '../../integration/connection-store.js'
import { createEngine } from '../../integration/engine-adapter.js'
import { createKeyStore } from '../../integration/key-store.js'
import { createModelHealth } from '../../integration/model-health.js'
import { createPlan } from '../../integration/plan-adapter.js'
import type { PlanPort } from '../../integration/plan-port.js'
import { factsOf } from '../../integration/report.js'
import { createMoveRecord } from '../../integration/move-notes.js'
import { createModelService } from '../../integration/service.js'
import { createRemovals } from '../../integration/removals.js'
import { memoryText } from '../../integration/tests/support.js'
import { createUsageRecord } from '../../integration/usage-record.js'
import { modelsState } from '../../integration/view.js'
import { PLAN_ADDRESS, PLAN_KIND, PLAN_MODELS } from '../plan-connection.js'
import { planRequestBody } from '../plan-request.js'
import { fakeNet, fakeSecrets, requestFor } from './plan-support.js'

const NOW = 1_800_000_000_000
const SECRETS = /access-|refresh-|oaiapp_|user-fixture/

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

interface Over {
  /** The sign-in's answer never comes. */
  readonly silent?: boolean
  readonly plan?: boolean
  readonly from?: { readonly kept: ReturnType<typeof memoryText>, readonly auth: ReturnType<typeof createPlanAuth> }
}

function rig (over: Over = {}) {
  const auth = over.from?.auth ?? createPlanAuth(() => NOW)
  const kept = over.from?.kept ?? memoryText()
  const secrets = fakeSecrets()
  const net = fakeNet()
  const made = createPlan({ net: net.net, secrets, kept, fetch: planAuthFetch(auth).fetch, now: () => NOW })
  const engine = createEngine({ planRequest: planRequestBody, now: () => NOW })
  const store = createConnectionStore({ kinds: engine.kinds, kept, now: () => NOW })
  const keys = createKeyStore({ secrets, kept })
  const health = createModelHealth(() => NOW, FAILURE_WORDS)
  const usage = createUsageRecord({ kept, now: () => NOW })
  const plan: PlanPort | undefined = over.plan === false ? undefined : made
  const removals = createRemovals({ kept, keys, listed: (id) => store.get(id) !== undefined, ...(plan === undefined ? {} : { plan }) })
  const shared = { engine, store, keys, removals, health, usage, moved: createMoveRecord({ kept, store }), fetchFor: () => async () => new Response('{}'), ...(plan === undefined ? {} : { plan }) }
  const service = createModelService({ ...shared, now: () => NOW, changed: () => {} })
  /** Starts a sign-in and, unless the answer is silent, sends the browser back to the listener as the person approving does. Resolves with how it ended. */
  async function signIn (id?: string): Promise<ReturnType<typeof service.signInState>> {
    await service.signIn(id)
    const state = service.signInState()
    if (state.status === 'waiting' && over.silent !== true) await net.send(requestFor(auth.redirectFor(state.url)))
    await vi.waitFor(() => { expect(service.signInState().status).not.toBe('waiting') })
    return service.signInState()
  }
  return { auth, kept, store, health, service, plan: made, shared, signIn }
}

async function connected (r = rig()): Promise<{ r: ReturnType<typeof rig>, id: string }> {
  expect(await r.signIn()).toEqual({ status: 'done' })
  return { r, id: r.store.list()[0]?.id ?? '' }
}

describe('connecting the plan', () => {
  it('keeps the plan as a connection paid by a plan, with the sign-in sealed and no secret anywhere else', async () => {
    const { r, id } = await connected()
    expect(r.store.list()).toEqual([expect.objectContaining({ kind: PLAN_KIND, name: 'ChatGPT plan', billing: 'subscription', baseUrl: PLAN_ADDRESS })])
    expect(r.store.list()[0]?.models.map((model) => model.id)).toEqual(PLAN_MODELS.map((model) => model.id))
    expect(JSON.stringify([...r.kept.held])).not.toMatch(SECRETS)
    const state = await modelsState(r.shared, r.service, r.service.signInState())
    expect(JSON.stringify(state)).not.toMatch(SECRETS)
    expect(await r.plan.subjectOf(id)).toBe('user-fixture-1')
  })

  it('is refused for a sign-in that did not complete or lacks what it must grant, and keeps nothing', async () => {
    const lacking = rig()
    lacking.auth.grant = 'openid profile email offline_access resource.invoke'
    expect(await lacking.signIn()).toMatchObject({ status: 'failed' })
    expect(lacking.store.list()).toEqual([])
    const given = rig({ silent: true })
    await given.service.signIn(undefined)
    given.service.cancelSignIn()
    await vi.waitFor(() => { expect(given.service.signInState()).toEqual({ status: 'none' }) })
    expect(given.store.list()).toEqual([])
  })

  it('is one connection for one account: a second sign-in of the same account keeps nothing and revokes what it got', async () => {
    const { r } = await connected()
    expect(await r.signIn()).toEqual({ status: 'failed', words: 'that account is already connected' })
    expect(r.store.list()).toHaveLength(1)
    expect(r.auth.revoked).toEqual([r.auth.lastRefresh()])
  })

  it('cannot be made where there is no way to sign in, and cannot be made as a key', async () => {
    const none = rig({ plan: false })
    expect(await none.service.signIn(undefined)).toMatchObject({ ok: false, reason: 'unavailable' })
    const r = rig()
    expect(await r.service.add({ kind: PLAN_KIND, name: 'ChatGPT plan', key: 'sk-a-key' })).toMatchObject({ ok: false, reason: 'invalid' })
    expect(r.store.list()).toEqual([])
  })

  it('is kept across a restart, signed in, with the same account', async () => {
    const { r, id } = await connected()
    const next = rig({ from: r })
    await next.plan.warm([id])
    expect(next.store.list().map((connection) => connection.id)).toEqual([id])
    expect(next.plan.signInState(id)).toBe('signed-in')
    expect(await next.plan.subjectOf(id)).toBe('user-fixture-1')
    expect(await next.plan.accessFor(id)).toBe(r.auth.lastAccess())
  })
})

describe('a plan whose sign-in is gone', () => {
  it('says it needs a sign-in once the records are read, before it is first asked', async () => {
    const { r, id } = await connected()
    r.kept.remove(`plan:${id}`)
    const next = rig({ from: r })
    await next.plan.warm([id])
    const state = await modelsState(next.shared, next.service, next.service.signInState())
    expect(state.rows[0]).toMatchObject({ kind: PLAN_KIND, state: 'needs-sign-in', reason: 'auth' })
  })

  it('is signed in again as the client the service issued, and only as the same account; the connection stays the same', async () => {
    const { r, id } = await connected()
    r.health.failed(id, 'auth')
    expect(await r.signIn(id)).toEqual({ status: 'done' })
    expect(r.auth.authorizations.at(-1)?.clientId).toBe('oaiapp_fixture0001')
    expect(r.health.stateOf(id)).toBe('connected')
    expect(r.store.list().map((connection) => connection.id)).toEqual([id])
  })

  it('does not take the sign-in of another account in the place of the account the connection is of', async () => {
    const { r, id } = await connected()
    const before = r.auth.lastRefresh()
    vi.spyOn(r.plan, 'subjectOf').mockResolvedValue('another-account')
    expect(await r.signIn(id)).toEqual({ status: 'failed', words: 'that is another account than this connection\'s' })
    expect(r.auth.revoked).toEqual([r.auth.lastRefresh()])
    expect(r.auth.lastRefresh()).not.toBe(before)
  })

  it('is no sign-in for a connection that is not a plan', async () => {
    expect(await rig().service.signIn('model-ffffffffffff')).toMatchObject({ ok: false, reason: 'invalid' })
  })
})

describe('removing the plan', () => {
  it('revokes the refresh token at the service, then deletes it with the connection, and a restart does not bring it back', async () => {
    const { r, id } = await connected()
    const refresh = r.auth.lastRefresh()
    expect(await r.service.remove(id)).toEqual({ ok: true })
    expect(r.auth.revoked).toEqual([refresh])
    expect(r.auth.isLive(refresh)).toBe(false)
    await vi.waitFor(() => { expect(r.kept.held.has(`plan:${id}`)).toBe(false) })
    expect(rig({ from: r }).store.list()).toEqual([])
  })

  it('still removes it, and says so in the log, when the service could not be asked to revoke', async () => {
    const { r, id } = await connected()
    vi.spyOn(r.plan, 'revoke').mockResolvedValue(false)
    expect(await r.service.remove(id)).toEqual({ ok: true })
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('could not be revoked'))
    expect(r.store.list()).toEqual([])
    await vi.waitFor(() => { expect(r.kept.held.has(`plan:${id}`)).toBe(false) })
  })
})

describe('what is told of the plan', () => {
  it('is the kind, the billing, the state and fixed words: no account, token, code or address', async () => {
    const { r, id } = await connected()
    const facts = factsOf({ ...r.shared, connections: r.store.list() }, true)
    expect(facts).toMatchObject({ 'c1.kind': PLAN_KIND, 'c1.billing': 'subscription', 'c1.state': 'connected', 'c1.calls': 'none' })
    expect(JSON.stringify(facts)).not.toMatch(SECRETS)
    expect(JSON.stringify(facts)).not.toContain(id)
    expect(JSON.stringify(facts)).not.toMatch(/openai\.com|ChatGPT/)
  })

  it('says a plan that is spent is at its usage limit, and lets it be tried again', async () => {
    const { r, id } = await connected()
    r.health.failed(id, 'usage-limit')
    expect((await modelsState(r.shared, r.service, r.service.signInState())).rows[0]).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })
    expect(r.health.paused(id)).toBe(true)
    r.service.resume(id)
    expect(r.health.paused(id)).toBe(false)
  })

  it('is a connection that needs a sign-in where the browser has no way to sign in', async () => {
    const { r } = await connected()
    const bare = rig({ from: r, plan: false })
    expect((await modelsState(bare.shared, bare.service, bare.service.signInState())).rows[0]).toMatchObject({ state: 'needs-sign-in', reason: 'auth' })
  })
})
