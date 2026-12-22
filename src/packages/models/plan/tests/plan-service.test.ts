// The ChatGPT plan as a connection of the service: connecting it through a sign-in, signing it in again as the same account, what a removal does at
// the service, and what the report and the Models page are told.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPlanAuth, planAuthFetch } from '../../../../../test/integrations/plan-auth-fixture.ts'
import type { NewBuiltIn } from '../../../../main/integrations/registry-edit.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import type { CodeProvider } from '../../../../main/standards/standard-router.js'
import { createCallLedger } from '../../../../main/standards/model-providers/call-ledger.js'
import { createConnectionStore } from '../../../../main/standards/model-providers/connection-store.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { createModelHealth } from '../../../../main/standards/model-providers/model-health.js'
import { createModelService } from '../../../../main/standards/model-providers/model-service.js'
import type { ModelPlaces } from '../../../../main/standards/model-providers/model-service.js'
import { PLAN_ADDRESS, PLAN_KIND, PLAN_MODELS } from '../plan-connection.js'
import { createPlanFlow } from '../plan-flow.js'
import type { SignInTab } from '../plan-flow.js'
import { createHostIdentity } from '../plan-host-id.js'
import { createPlanSessions } from '../plan-sessions.js'
import { createRedirectTab } from '../plan-redirect.js'
import { NOW, fakeRunner } from '../../../../main/standards/model-providers/tests/provider-support.js'
import { fakeNet, requestFor } from './plan-support.js'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-plan-service-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

function rig (over: { tab?: (auth: ReturnType<typeof createPlanAuth>) => SignInTab, plan?: boolean, dir?: string } = {}) {
  const folder = over.dir ?? dir
  const auth = createPlanAuth(() => NOW)
  const wire = planAuthFetch(auth).fetch
  const vault = createCredentialVault({ path: join(folder, 'credentials.json'), storage: createFakeKeyring() })
  const sessions = createPlanSessions({ vault, fetch: wire, now: () => NOW })
  const fake = fakeNet()
  const approving = createRedirectTab({ net: fake.net, openPage: (url) => { void fake.send(requestFor(auth.redirectFor(url))) } })
  const flow = createPlanFlow({ fetch: wire, host: createHostIdentity(vault), tab: over.tab?.(auth) ?? approving, now: () => NOW })
  const providers = new Map<string, CodeProvider>()
  const rows = new Map<string, NewBuiltIn>()
  const places: ModelPlaces = {
    addProvider: (provider) => { providers.set(provider.id, provider) },
    removeProvider: (id) => { providers.delete(id) },
    bind: () => () => {},
    seedRows: (made) => { for (const row of made) rows.set(row.id, row) },
    retireRows: (ids) => { for (const id of ids) rows.delete(id) }
  }
  const health = createModelHealth(() => NOW)
  const service = createModelService({
    store: createConnectionStore({ path: join(folder, 'connections.json'), now: () => NOW }),
    vault, ledger: createCallLedger({ now: () => NOW }), health, runner: fakeRunner(), places,
    fetchFor: () => globalThis.fetch, partiesOf: () => ({ caller: 'https://bisq.eth' }), now: () => NOW,
    // The core's service knows its own list of failures; the package's has two more (the listener's).
    ...(over.plan === false ? {} : { plan: { sessions, flow: flow as NonNullable<Parameters<typeof createModelService>[0]['plan']>['flow'] } })
  })
  return { service, auth, sessions, health, vault, providers, rows, folder }
}

describe('connecting the plan', () => {
  it('keeps the plan as a connection paid by a plan, with the sign-in in the vault and no secret anywhere else', async () => {
    const r = rig()
    const result = await r.service.connectChatGpt()
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const { connection } = result
    expect(connection).toMatchObject({ kind: PLAN_KIND, name: 'ChatGPT plan', billing: 'subscription', local: false, state: 'connected' })
    expect(connection.models.map((model) => model.id)).toEqual(PLAN_MODELS.map((model) => model.id))
    expect(r.providers.get(connection.id)).toMatchObject({ billing: 'subscription', codes: ['LLM_0_1'] })
    expect(r.rows.get(`builtin:${connection.id}`)).toMatchObject({ note: 'paid by a plan', key: 'LLM_0_1' })
    const descriptions = readFileSync(join(r.folder, 'connections.json'), 'utf8')
    expect(descriptions).toContain(PLAN_ADDRESS)
    expect(descriptions).not.toMatch(/access-|refresh-|oaiapp_|user-fixture/)
    const vaultFile = readFileSync(join(r.folder, 'credentials.json'), 'utf8')
    expect(vaultFile).not.toMatch(/access-|refresh-|oaiapp_|user-fixture/)
    expect(JSON.stringify(result)).not.toMatch(/access-|refresh-|oaiapp_|user-fixture/)
    expect(await r.sessions.signedIn(connection.id)).toBe(true)
  })

  it('is refused for a sign-in that did not complete, and keeps nothing', async () => {
    const closed = rig({ tab: () => ({ open: async () => undefined }) })
    expect(await closed.service.connectChatGpt()).toEqual({ ok: false, reason: 'sign-in', failure: 'cancelled' })
    expect(closed.service.connections()).toEqual([])
    const lacking = rig()
    lacking.auth.grant = 'openid profile email offline_access resource.invoke'
    expect(await lacking.service.connectChatGpt()).toEqual({ ok: false, reason: 'sign-in', failure: 'scope' })
    expect(lacking.service.connections()).toEqual([])
  })

  it('is one connection for one account: a second sign-in of the same account keeps nothing and revokes what it got', async () => {
    const r = rig()
    await r.service.connectChatGpt()
    expect(await r.service.connectChatGpt()).toEqual({ ok: false, reason: 'already' })
    expect(r.service.connections()).toHaveLength(1)
    expect(r.auth.revoked).toHaveLength(1)
    expect(r.auth.revoked[0]).toBe(r.auth.lastRefresh())
  })

  it('cannot be made where there is no tab to sign in on, and cannot be made as a key', async () => {
    const none = rig({ plan: false })
    expect(await none.service.connectChatGpt()).toEqual({ ok: false, reason: 'unavailable' })
    const r = rig()
    expect(await r.service.add({ kind: PLAN_KIND, name: 'ChatGPT plan' }, 'sk-a-key')).toEqual({ ok: false, reason: 'invalid' })
    expect(r.service.connections()).toEqual([])
  })

  it('is kept across a restart, signed in, with the same account', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    const next = rig({ dir: r.folder })
    next.service.start()
    expect(next.service.connections().map((connection) => connection.id)).toEqual([made.connection.id])
    expect(next.service.connections()[0]?.state).toBe('connected')
    expect(await next.sessions.subjectOf(made.connection.id)).toBe('user-fixture-1')
    expect(await next.sessions.accessFor(made.connection.id)).toBe(r.auth.lastAccess())
  })
})

describe('a plan whose sign-in is gone', () => {
  it('says it needs a sign-in once the records are read, before it is first asked', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    await r.vault.put(made.connection.id, JSON.stringify({ v: 1, clientId: 'oaiapp_fixture0001', subject: 'user-fixture-1' }))
    const next = rig({ dir: r.folder })
    next.service.start()
    await vi.waitFor(() => { expect(next.service.connections()[0]?.state).toBe('needs-sign-in') })
    expect(next.service.statuses()[0]).toMatchObject({ kind: PLAN_KIND, state: 'needs-sign-in', reason: 'auth', signIn: 'signed-out' })
  })

  it('is signed in again as the client the service issued, and only as the same account; the connection stays the same', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    const { id } = made.connection
    r.health.failed(id, 'auth')
    const again = await r.service.signInAgain(id)
    expect(again.ok).toBe(true)
    expect(r.auth.authorizations.at(-1)?.clientId).toBe('oaiapp_fixture0001')
    expect(r.service.connections()[0]).toMatchObject({ id, state: 'connected' })
    expect(r.service.connections()).toHaveLength(1)
  })

  it('does not take the sign-in of another account in the place of the account the connection is of', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    const before = r.auth.lastRefresh()
    vi.spyOn(r.sessions, 'subjectOf').mockResolvedValue('another-account')
    expect(await r.service.signInAgain(made.connection.id)).toEqual({ ok: false, reason: 'sign-in', failure: 'identity' })
    expect(r.auth.revoked).toEqual([r.auth.lastRefresh()])
    expect(r.auth.lastRefresh()).not.toBe(before)
  })

  it('is no sign-in for a connection that is not a plan', async () => {
    const r = rig()
    expect(await r.service.signInAgain('model-ffffffffffff')).toEqual({ ok: false, reason: 'invalid' })
  })
})

describe('removing the plan', () => {
  it('revokes the refresh token at the service, then deletes it with the connection, and a restart does not bring it back', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    const refresh = r.auth.lastRefresh()
    expect(await r.service.remove(made.connection.id)).toBe(true)
    expect(r.auth.revoked).toEqual([refresh])
    expect(r.auth.isLive(refresh)).toBe(false)
    expect(r.vault.has(made.connection.id)).toBe(false)
    expect(r.service.connections()).toEqual([])
    expect(r.providers.size).toBe(0)
    const next = rig({ dir: r.folder })
    next.service.start()
    expect(next.service.connections()).toEqual([])
  })

  it('still removes it, and says so in the log, when the service could not be asked to revoke', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    vi.spyOn(r.sessions, 'revoke').mockResolvedValue(false)
    expect(await r.service.remove(made.connection.id)).toBe(true)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('could not be revoked'))
    expect(r.vault.has(made.connection.id)).toBe(false)
  })
})

describe('what is told of the plan', () => {
  it('is the kind, the state, the failure kind and whether it is signed in: no account, token, code or address', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    const [status] = r.service.statuses()
    expect(status).toMatchObject({ kind: PLAN_KIND, billing: 'subscription', local: false, state: 'connected', reason: '', signIn: 'signed-in', calls: 0 })
    expect(JSON.stringify(status)).not.toMatch(/access-|refresh-|oaiapp_|user-fixture|openai\.com|ChatGPT/)
  })

  it('says a plan that is spent is at its usage limit, and lets it be tried again', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    r.health.failed(made.connection.id, 'usage-limit')
    expect(r.service.connections()[0]).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })
    expect(r.health.paused(made.connection.id)).toBe(true)
    r.service.resume(made.connection.id)
    expect(r.health.paused(made.connection.id)).toBe(false)
  })

  it('is a connection that needs a sign-in where the browser has no way to sign in', async () => {
    const r = rig()
    const made = await r.service.connectChatGpt()
    if (!made.ok) throw new Error('refused')
    const bare = rig({ dir: r.folder, plan: false })
    bare.service.start()
    expect(bare.service.connections()[0]).toMatchObject({ state: 'needs-sign-in', reason: 'auth' })
  })
})
