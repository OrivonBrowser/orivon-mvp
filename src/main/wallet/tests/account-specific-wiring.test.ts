import { beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { CodeGrantCaller } from '../../../broker/use-contracts.js'
import type { CallContext } from '../../../standards/call-context.js'
import type { AccountProvider } from '../../../wallet/account.js'
import type { RunningOnTheFly } from '../account-specific-door.js'
import { createAccountSpecificGrants } from '../account-specific-grant.js'

const confirmAndSignAsGiven = vi.fn()
vi.mock('../sign-flow.js', () => ({ confirmAndSignAsGiven }))

const { UNREADABLE_COMMUNITY_FACTS, createAccountSpecificSeat } = await import('../account-specific-wiring.js')

const SITE = 'https://token-site.eth'
const PRINCIPAL = integrationPrincipal(SITE, 'support') ?? ''
const HASH = 'a'.repeat(64)
const CODE = 'TOKEN_0_1@token-site.eth'
const PATH = "m/44'/9999'/0'/0/0"
const KEY = new Uint8Array(33).fill(2)
const contents = { id: 'tab' }
const RUNNING: RunningOnTheFly = { origin: SITE, declarationHash: HASH, name: 'Support', code: CODE }

const provider = (): AccountProvider & { accountGetKey: ReturnType<typeof vi.fn> } => ({ accountGetKey: vi.fn(async () => ({ ok: true, publicKey: KEY })) }) as never
const serves = (extra: Partial<CallContext> = {}): CallContext => ({ caller: PRINCIPAL, onBehalfOf: SITE, sender: 7, depth: 2, deadlineAt: Date.now() + 60_000, ...extra })

function seatWith (options: { accounts?: Array<{ entryId: string, id: string, label: string, origin: string }>, tabOn?: boolean, confirmUse?: (origin: string, principal: string, tab: number | undefined, callerOf: () => CodeGrantCaller, signal: AbortSignal) => Promise<boolean> } = {}) {
  const providers: Record<string, ReturnType<typeof provider>> = { builtin: provider(), signer: provider() }
  const accounts = options.accounts ?? [{ entryId: 'builtin', id: 'main', label: 'Main account', origin: 'builtin' }, { entryId: 'signer', id: 'x', label: 'Signer account', origin: 'https://signer.example' }]
  const grants = createAccountSpecificGrants(null)
  const prompt = vi.fn(async () => ({ decision: 'remembered', account: 'a1' }) as const)
  const notice = vi.fn(async () => {})
  const seat = createAccountSpecificSeat({
    grants,
    running: (principal) => principal === PRINCIPAL ? RUNNING : undefined,
    service: {
      sources: async () => ({ accounts: accounts.map((each) => ({ entryId: each.entryId, summary: { id: each.id, label: each.label, providerOrigin: each.origin } })) }) as never,
      accountOf: (entryId) => providers[entryId]
    },
    flow: { places: { contentsById: () => contents, stillOnContents: () => options.tabOn !== false } } as never,
    prompt,
    notice,
    loadedUnder: async () => 'checked',
    confirmUse: options.confirmUse,
    strike: () => {}
  })
  return { seat, providers, grants, prompt, notice }
}

const keyCall = (context: CallContext | undefined) => ({ principal: PRINCIPAL, fn: 'accountGetKey', args: ['', { scheme: 'secp256k1-ecdsa', path: PATH }], serves: context, signal: new AbortController().signal })
const signCall = (payload = new Uint8Array(32).fill(7)) => ({ principal: PRINCIPAL, fn: 'accountOperate', args: ['', { scheme: 'secp256k1-ecdsa', path: PATH, payloadType: 'digest-ecdsa', payload }], serves: serves(), signal: new AbortController().signal })

beforeEach(() => { confirmAndSignAsGiven.mockReset() })

describe('the Account door built from the wallet\'s parts', () => {
  it('offers the door to the integration a site runs for itself and to no other', () => {
    const { seat } = seatWith()
    expect(seat.offers(PRINCIPAL)).toEqual(['accountGetKey', 'accountOperate'])
    expect(seat.offers(integrationPrincipal('https://other.example', 'support') ?? '')).toBeNull()
  })

  it('asks with the accounts the wallet has, named by where their keys are kept, and uses the one the person picked', async () => {
    const { seat, prompt, providers } = seatWith()
    const answer = await seat.call(keyCall(serves()))
    expect(prompt).toHaveBeenCalledTimes(1)
    const asked = (prompt.mock.calls[0] as unknown as [{ accounts: unknown, code: string, origin: string }])[0]
    expect(asked.accounts).toEqual([{ id: 'a0', label: 'Main account', where: 'this computer' }, { id: 'a1', label: 'Signer account', where: 'signer.example' }])
    expect(asked.origin).toBe(SITE)
    expect(providers['signer']?.accountGetKey).toHaveBeenCalledWith('x', { scheme: 'secp256k1-ecdsa', path: PATH }, { signal: expect.any(AbortSignal) })
    expect(providers['builtin']?.accountGetKey).not.toHaveBeenCalled()
    expect(answer).toEqual({ ok: true, publicKey: KEY })
  })

  it('asks in the tab the chain serves, and in none once that tab has left the site', async () => {
    const { seat, prompt } = seatWith()
    await seat.call(keyCall(serves()))
    const caller = (prompt.mock.calls[0] as unknown as [{ caller: { contents: () => unknown, stillOn: () => boolean } }])[0].caller
    expect(caller.contents()).toBe(contents)
    expect(caller.stillOn()).toBe(true)
    const left = seatWith({ tabOn: false })
    await expect(left.seat.call(keyCall(serves()))).rejects.toMatchObject({ code: 'closed' })
    expect(left.prompt).not.toHaveBeenCalled()
  })

  it('asks again about a grant it holds in the tab the chain serves, builds the caller only when asked, and fails closed once that tab has left', async () => {
    const callers: CodeGrantCaller[] = []
    const confirmUse = vi.fn(async (_origin: string, _principal: string, _tab: number | undefined, callerOf: () => CodeGrantCaller) => { if (callers.length === 0) callers.push(callerOf()); return true })
    const { seat, grants, providers } = seatWith({ confirmUse })
    grants.grant({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin', accountId: 'main', label: 'Main account' }, duration: 'remembered' })
    await seat.call(keyCall(serves()))
    expect(confirmUse).toHaveBeenCalledWith(SITE, PRINCIPAL, 7, expect.any(Function), expect.any(AbortSignal))
    expect(callers[0]?.contents?.()).toBe(contents)
    expect(providers['builtin']?.accountGetKey).toHaveBeenCalledTimes(1)

    const idle = vi.fn(async (_origin: string, _principal: string, _tab: number | undefined, _callerOf: () => CodeGrantCaller) => true)
    const never = seatWith({ confirmUse: idle })
    never.grants.grant({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin', accountId: 'main', label: 'Main account' }, duration: 'remembered' })
    await never.seat.call(keyCall(serves()))
    expect(idle.mock.calls[0]?.[3], 'a function, not yet called').toBeTypeOf('function')

    const left = seatWith({ tabOn: false, confirmUse: async (_o, _p, _t, callerOf) => { callerOf(); return true } })
    left.grants.grant({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin', accountId: 'main', label: 'Main account' }, duration: 'remembered' })
    await expect(left.seat.call(keyCall(serves()))).rejects.toMatchObject({ code: 'closed' })
  })

  it('has no tab to ask in for a chain with no page at its root', async () => {
    const { seat, prompt } = seatWith()
    const { sender: _sender, ...noPage } = serves()
    await expect(seat.call(keyCall(noPage))).rejects.toMatchObject({ code: 'closed' })
    expect(prompt).not.toHaveBeenCalled()
  })

  it('shows the notice when the wallet has no account to ask about', async () => {
    const { seat, notice, prompt } = seatWith({ accounts: [] })
    await expect(seat.call(keyCall(serves()))).rejects.toMatchObject({ code: 'denied' })
    expect(prompt).not.toHaveBeenCalled()
    expect(notice).toHaveBeenCalledTimes(1)
    expect((notice.mock.calls[0] as unknown as [{ origin: string }])[0]).toMatchObject({ origin: SITE })
  })

  it('asks the person to confirm a signature as unreadable, with the bytes shown, and answers the signature they confirmed', async () => {
    const { seat, grants } = seatWith()
    grants.grant({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin', accountId: 'main', label: 'Main account' }, duration: 'remembered' })
    confirmAndSignAsGiven.mockResolvedValueOnce(new Uint8Array([1, 2, 3]))
    const answer = await seat.call(signCall())
    expect(answer).toEqual({ ok: true, signature: new Uint8Array([1, 2, 3]) })
    const [, job] = confirmAndSignAsGiven.mock.calls[0] as [unknown, { session: { principal: string, root: string }, code: string, facts: unknown, notes: Array<{ label: string, value: string }> }]
    expect(job.session).toMatchObject({ principal: PRINCIPAL, root: SITE })
    expect(job.code).toBe(CODE)
    expect(job.facts).toBe(UNREADABLE_COMMUNITY_FACTS)
    expect(job.notes).toEqual([{ label: 'Payload', value: '07'.repeat(32) }])
  })

  it('reads the key it signs with, and every key it reads for the sheet, in a scope the sheet\'s Cancel ends', async () => {
    const { seat, grants, providers } = seatWith()
    grants.grant({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin', accountId: 'main', label: 'Main account' }, duration: 'remembered' })
    confirmAndSignAsGiven.mockResolvedValueOnce(new Uint8Array([1]))
    const call = signCall()
    await seat.call(call)
    const [, job] = confirmAndSignAsGiven.mock.calls[0] as [unknown, { session: { scope?: { serving?: object, signal?: AbortSignal }, stop?: () => void, readKey: (scheme: string, path: string) => Promise<unknown> }, context: { signal: AbortSignal } }]
    const read = providers['builtin']?.accountGetKey.mock.calls ?? []
    expect(read.length, 'the key was read to sign with').toBeGreaterThan(0)
    const scope = job.session.scope
    expect(scope?.serving).toBe(job.context)
    expect(scope?.signal?.aborted).toBe(false)
    expect(job.context.signal).toBe(call.signal)
    await job.session.readKey('secp256k1-ecdsa', PATH)
    expect(providers['builtin']?.accountGetKey.mock.calls.at(-1)?.[2], 'a later read made for the call').toBe(scope)
    job.session.stop?.()
    expect(scope?.signal?.aborted).toBe(true)
  })

  it('shortens a long payload on the sheet, and fails the call when the person rejects', async () => {
    const { seat, grants } = seatWith()
    grants.grant({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin', accountId: 'main', label: 'Main account' }, duration: 'remembered' })
    confirmAndSignAsGiven.mockRejectedValueOnce(Object.assign(new Error('rejected'), { code: 'denied' }))
    await expect(seat.call(signCall(new Uint8Array(1000).fill(255)))).rejects.toMatchObject({ code: 'denied' })
    const [, job] = confirmAndSignAsGiven.mock.calls[0] as [unknown, { notes: Array<{ value: string }> }]
    expect(job.notes[0]?.value.endsWith('...')).toBe(true)
    expect(job.notes[0]?.value.length).toBeLessThan(500)
  })

  it('says the sheet cannot be read and rates it severe', () => {
    expect(UNREADABLE_COMMUNITY_FACTS.headline).toBe('Orivon cannot read what this asks you to sign')
    expect(UNREADABLE_COMMUNITY_FACTS.chips?.[0]?.kind).toBe('danger')
  })
})
