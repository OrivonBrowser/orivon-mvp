import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPlanAuth, planAuthFetch } from '../../../../../test/integrations/plan-auth-fixture.ts'
import { createPlanFlow } from '../plan-flow.js'
import type { SignInTab } from '../plan-flow.js'
import { createHostIdentity } from '../plan-host-id.js'
import { createRedirectTab } from '../plan-redirect.js'
import { PLAN_DIRECT_SCOPE, SIGN_IN_WORDS } from '../plan-sign-in.js'
import { fakeNet, mapStorage, requestFor, vaultOver } from './plan-support.js'

const NOW = 1_800_000_000_000
let storage = mapStorage()
beforeEach(() => { storage = mapStorage() })

function flow (tab: (auth: ReturnType<typeof createPlanAuth>) => SignInTab, patienceMs?: number) {
  const auth = createPlanAuth(() => NOW)
  const host = createHostIdentity(vaultOver(storage))
  return { auth, flow: createPlanFlow({ fetch: planAuthFetch(auth).fetch, host, tab: tab(auth), now: () => NOW, ...(patienceMs === undefined ? {} : { patienceMs }) }) }
}

/** A tab that does what a person does: the page redirects back with the code. */
const approving = (auth: ReturnType<typeof createPlanAuth>): SignInTab => ({ open: async (url, matches) => {
  const back = auth.redirectFor(url)
  return matches(back) ? back : undefined
} })

describe('a sign-in from end to end', () => {
  it('registers the browser on the first sign-in with its host id, and gives back the tokens of the client the service issued', async () => {
    const { auth, flow: signIn } = flow(approving)
    const result = await signIn.signIn()
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.tokens).toMatchObject({ clientId: 'oaiapp_fixture0001', subject: 'user-fixture-1' })
    expect(result.tokens.scopes).toContain(PLAN_DIRECT_SCOPE)
    expect(auth.authorizations[0]?.hostId.startsWith('urn:ietf:params:oauth:jwk-thumbprint:sha-256:')).toBe(true)
    expect(auth.authorizations[0]?.clientId).toBe('dynamic_agent_client')
  })

  it('signs in as the issued client the second time, with the same host id', async () => {
    const { auth, flow: signIn } = flow(approving)
    await signIn.signIn()
    await signIn.signIn('oaiapp_fixture0001')
    expect(auth.authorizations.map((seen) => seen.clientId)).toEqual(['dynamic_agent_client', 'oaiapp_fixture0001'])
    expect(auth.authorizations[1]?.hostId).toBe(auth.authorizations[0]?.hostId)
    expect(auth.authorizations[1]?.agentNameHint).toBeUndefined()
  })

  it('is cancelled when the person closes the tab, and nothing was exchanged', async () => {
    const { auth, flow: signIn } = flow(() => ({ open: async () => undefined }))
    expect(await signIn.signIn()).toEqual({ ok: false, failure: 'cancelled' })
    expect(auth.tokenForms).toEqual([])
  })

  it('ends a sign-in the person does not finish, and closes the tab', async () => {
    let ended = false
    const { flow: signIn } = flow(() => ({ open: async (_url, _matches, signal) => await new Promise<undefined>((resolve) => { signal.addEventListener('abort', () => { ended = true; resolve(undefined) }) }) }), 20)
    expect(await signIn.signIn()).toEqual({ ok: false, failure: 'cancelled' })
    expect(ended).toBe(true)
  })

  it('refuses an answer that is not for this sign-in, without exchanging it', async () => {
    const { auth, flow: signIn } = flow(() => ({ open: async () => 'http://127.0.0.1:1455/auth/callback?code=stolen&state=other&client_id=oaiapp_x' }))
    expect(await signIn.signIn()).toEqual({ ok: false, failure: 'state' })
    expect(auth.tokenForms).toEqual([])
  })

  it('reports a person who declined', async () => {
    const { flow: signIn } = flow(() => ({ open: async (url) => `http://127.0.0.1:1455/auth/callback?error=access_denied&state=${new URL(url).searchParams.get('state') ?? ''}` }))
    expect(await signIn.signIn()).toEqual({ ok: false, failure: 'denied' })
  })

  it('allows one sign-in at a time, and the next one after it ends', async () => {
    const pages: Array<(address: string | undefined) => void> = []
    const { flow: signIn } = flow(() => ({ open: async () => await new Promise<string | undefined>((resolve) => { pages.push(resolve) }) }))
    const first = signIn.signIn()
    await vi.waitFor(() => { expect(pages).toHaveLength(1) })
    expect(await signIn.signIn()).toEqual({ ok: false, failure: 'busy' })
    pages[0]?.(undefined)
    expect(await first).toEqual({ ok: false, failure: 'cancelled' })
    const again = signIn.signIn()
    await vi.waitFor(() => { expect(pages).toHaveLength(2) })
    pages[1]?.(undefined)
    expect(await again).toEqual({ ok: false, failure: 'cancelled' })
  })

  it('completes over the listener: the person\'s page comes back to it, and the port is free afterwards', async () => {
    const fake = fakeNet()
    const { auth, flow: signIn } = flow((auth) => createRedirectTab({ net: fake.net, openPage: (url) => { void fake.send(requestFor(auth.redirectFor(url))) } }))
    expect((await signIn.signIn()).ok).toBe(true)
    expect(auth.tokenForms).toHaveLength(1)
    expect(fake.listening).toBe(false)
  })

  it('can be given up while the page is open, and the next one can start', async () => {
    const fake = fakeNet()
    let opened = false
    const { flow: signIn } = flow(() => createRedirectTab({ net: fake.net, openPage: () => { opened = true } }))
    const given = new AbortController()
    const first = signIn.signIn(undefined, given.signal)
    await vi.waitFor(() => { expect(opened).toBe(true) })
    given.abort()
    expect(await first).toEqual({ ok: false, failure: 'cancelled' })
    expect(fake.listening).toBe(false)
  })

  it('says in words that another program holds the port, and sends the person nowhere', async () => {
    const pages: string[] = []
    const { flow: signIn } = flow(() => createRedirectTab({ net: fakeNet({ fails: { code: 'limit', platformCode: 'EADDRINUSE' } }).net, openPage: (url) => { pages.push(url) } }))
    expect(await signIn.signIn()).toEqual({ ok: false, failure: 'port' })
    expect(SIGN_IN_WORDS.port).toContain('1455')
    expect(pages).toEqual([])
  })

  it('says the service could not be reached when its description does not come', async () => {
    const auth = createPlanAuth(() => NOW)
    const host = createHostIdentity(vaultOver(storage))
    const signIn = createPlanFlow({ fetch: async () => { throw new Error('offline') }, host, tab: approving(auth), now: () => NOW })
    expect(await signIn.signIn()).toEqual({ ok: false, failure: 'unreachable' })
  })
})
