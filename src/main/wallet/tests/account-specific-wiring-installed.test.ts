// The Account's door for a site's own integration, over an Account the person installed: the door's key read and its signature go through the real router and the
// real installed-Account proxy, as they do in the shell, with only the sheet replaced. The door asks the Account in the chain of the call it serves and with the end of
// that call, so the Account is answered, and the person's Cancel and the page leaving end the question the Account was asked.
import { compressedPublicKey } from '../../../../test/support/recorded-coin-bytes.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountDescriptor, AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { CallContext } from '../../../standards/call-context.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import type { AccountProvider, SignRequest } from '../../../wallet/account.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, ProviderContext } from '../../standards/standard-router.js'
import { ACCOUNT_CODE } from '../account-specific-door.js'
import type { RunningOnTheFly } from '../account-specific-door.js'
import { createAccountSpecificGrants } from '../account-specific-grant.js'
import { accountCallOf } from '../installed-accounts.js'
import { createIntegrationAccount } from '../integration-account.js'

const confirmAndSignAsGiven = vi.fn()
vi.mock('../sign-flow.js', () => ({ confirmAndSignAsGiven }))

const { createAccountSpecificSeat } = await import('../account-specific-wiring.js')

const SITE = 'https://token-site.eth'
const SITE_PRINCIPAL = integrationPrincipal(SITE, 'support') ?? ''
const ACCOUNT_ORIGIN = 'https://acct.example'
const ACCOUNT_PRINCIPAL = `integration:${ACCOUNT_ORIGIN}#acct`
const HASH = 'a'.repeat(64)
const PATH = 'm/9\'/0\'/0\'/0/0'
const ECDSA = 'secp256k1-ecdsa'
const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const SIGNATURE = new Uint8Array(65).fill(9)
const RUNNING: RunningOnTheFly = { origin: SITE, declarationHash: HASH, name: 'Support', code: 'TOKEN_0_1@token-site.eth' }

const descriptors: readonly AccountDescriptor[] = [
  { algorithm: { mode: 'hd-wallet', scheme: ECDSA, capabilities: ['sign'] }, key: { keyList: ['m/9\'/0\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 1024 } }
]
const declaration: AccountIntegration = { type: 'account', id: 'acct', name: 'Test account', descriptors }
const entry = { id: `${ACCOUNT_ORIGIN}#acct`, principal: ACCOUNT_PRINCIPAL, type: 'account', key: 'account', origin: ACCOUNT_ORIGIN, builtIn: false, name: 'Test account', scope: 'browser', state: 'on', order: 0, declaration, installedAt: 1 } as unknown as IntegrationEntry

/**
 * The Account's own page: answers a key at once (all but the reads after the first `holdKeyReadsAfter`, which it holds until it is told the call is over), and holds a
 * signature until it is told the call is over or the test gives the answer.
 */
function hostOf (holdKeyReadsAfter = Number.POSITIVE_INFINITY): { readonly provider: CodeProvider, readonly told: AbortSignal[], readonly keysTold: AbortSignal[], readonly answer: () => void } {
  const told: AbortSignal[] = []
  const keysTold: AbortSignal[] = []
  let answer: () => void = () => {}
  const provider: CodeProvider = {
    id: ACCOUNT_PRINCIPAL,
    name: 'Test account',
    where: 'acct.example',
    codes: [ACCOUNT_CODE],
    call: async (_code, fn, _args, context: ProviderContext) => {
      if (fn === 'accountGetKey') {
        keysTold.push(context.signal)
        if (keysTold.length <= holdKeyReadsAfter) return { ok: true, publicKey: compressedPublicKey(KEY) }
        return await new Promise((resolve) => { context.signal.addEventListener('abort', () => { resolve({ ok: false, reason: 'rejected' }) }, { once: true }) })
      }
      if (fn !== 'accountOperate') return { ok: false, reason: 'unsupported' }
      told.push(context.signal)
      return await new Promise((resolve) => {
        answer = () => { resolve({ ok: true, signature: SIGNATURE }) }
        context.signal.addEventListener('abort', () => { resolve({ ok: false, reason: 'rejected' }) }, { once: true })
      })
    }
  }
  return { provider, told, keysTold, answer: () => { answer() } }
}

function world (holdKeyReadsAfter?: number) {
  const host = hostOf(holdKeyReadsAfter)
  const router = createStandardRouter({ registry: createOfficialRegistry().asView(), providers: { providersFor: () => [host.provider], coreFor: () => [] }, now: Date.now })
  const account: AccountProvider = createIntegrationAccount({ entry: () => entry, call: accountCallOf(router, ACCOUNT_PRINCIPAL), strike: () => {} })
  const grants = createAccountSpecificGrants(null)
  grants.grant({ principal: SITE_PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: 'installed', accountId: 'main', label: 'Test account' }, duration: 'remembered' })
  const seat = createAccountSpecificSeat({
    grants,
    running: (principal) => principal === SITE_PRINCIPAL ? RUNNING : undefined,
    service: {
      sources: async () => ({ accounts: [{ entryId: 'installed', summary: { id: 'main', label: 'Test account', providerOrigin: ACCOUNT_ORIGIN } }] }) as never,
      accountOf: (entryId) => entryId === 'installed' ? account : undefined
    },
    flow: { places: { contentsById: () => ({ id: 'tab' }), stillOnContents: () => true } } as never,
    prompt: async () => ({ decision: 'remembered', account: 'a0' }) as const,
    notice: async () => {},
    loadedUnder: async () => 'checked',
    strike: () => {}
  })
  return { seat, host }
}

/** The call as the host's channel hands it: the chain it serves is a call context of its own, which the router did not hand out. */
const serves = (extra: Partial<CallContext> = {}): CallContext => ({ caller: SITE_PRINCIPAL, onBehalfOf: SITE, sender: 7, depth: 2, deadlineAt: Number.POSITIVE_INFINITY, ...extra })
const keyCall = (signal = new AbortController().signal) => ({ principal: SITE_PRINCIPAL, fn: 'accountGetKey', args: ['', { scheme: ECDSA, path: PATH }], serves: serves(), signal })
const signCall = (signal = new AbortController().signal) => ({ principal: SITE_PRINCIPAL, fn: 'accountOperate', args: ['', { scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: new Uint8Array(32).fill(7) }], serves: serves(), signal })

/** What the sheet of the flow does with the Account once the person confirms: it asks for the signature in the context the job carries and with the end of the work, which the person's Cancel ends. */
type Job = { readonly session: { readonly account: AccountProvider, readonly address: { readonly accountId: string }, readonly readKey: (scheme: string, path: string) => Promise<Uint8Array | null>, readonly stop?: () => void }, readonly context: ProviderContext, readonly request: SignRequest }
const confirmingOnTheSheet = (working: AbortController = new AbortController()) => async (_deps: unknown, job: Job): Promise<Uint8Array> => {
  const answer = await job.session.account.accountOperate(job.session.address.accountId, job.request, { serving: job.context, signal: working.signal })
  if (!answer.ok) throw Object.assign(new Error(answer.reason), { code: 'denied' })
  return answer.signature
}

beforeEach(() => { confirmAndSignAsGiven.mockReset() })

describe('the Account door over an installed Account', () => {
  it('gives a site\'s own coin the Account\'s public key', async () => {
    const { seat } = world()
    expect(await seat.call(keyCall())).toEqual({ ok: true, publicKey: compressedPublicKey(KEY) })
  })

  it('reads the key it signs with, in the chain of the call it serves, and the signature is the Account\'s', async () => {
    const { seat, host } = world()
    confirmAndSignAsGiven.mockImplementation(confirmingOnTheSheet())
    const signing = seat.call(signCall())
    await vi.waitFor(() => { expect(host.told).toHaveLength(1) })
    host.answer()
    expect(await signing).toEqual({ ok: true, signature: SIGNATURE })
  })

  it('hands the sheet a context the router takes as the parent of an Account\'s call, so every question the sheet puts is answered', async () => {
    const { seat, host } = world()
    let context: ProviderContext | undefined
    confirmAndSignAsGiven.mockImplementation(async (_deps: unknown, job: Job) => {
      context = job.context
      return await confirmingOnTheSheet()(_deps, job)
    })
    const signing = seat.call(signCall())
    await vi.waitFor(() => { expect(host.told).toHaveLength(1) })
    host.answer()
    await signing
    expect(context).toMatchObject({ depth: 2 })
    expect(context?.signal).toBeInstanceOf(AbortSignal)
  })

  it('ends the question the Account was asked when the call it serves ends, the page leaving among the ways', async () => {
    const { seat, host } = world()
    confirmAndSignAsGiven.mockImplementation(confirmingOnTheSheet())
    const ended = new AbortController()
    const signing = seat.call(signCall(ended.signal))
    await vi.waitFor(() => { expect(host.told).toHaveLength(1) })
    expect(host.told[0]?.aborted).toBe(false)
    ended.abort()
    expect(host.told[0]?.aborted, 'the Account was never told the call is over').toBe(true)
    await expect(signing).rejects.toMatchObject({ code: 'denied' })
  })

  it('ends the question the Account was asked when the person cancels on the sheet', async () => {
    const { seat, host } = world()
    const working = new AbortController()
    confirmAndSignAsGiven.mockImplementation(async (deps: unknown, job: Job) => {
      const answering = confirmingOnTheSheet(working)(deps, job)
      await vi.waitFor(() => { expect(host.told).toHaveLength(1) })
      working.abort()
      job.session.stop?.()
      return await answering
    })
    await expect(seat.call(signCall())).rejects.toMatchObject({ code: 'denied' })
    expect(host.told[0]?.aborted).toBe(true)
  })

  it('puts a key read the flow makes through the session\'s reader (the key an answer is checked against) in the chain of the call, and ends it with the call', async () => {
    const { seat, host } = world(1)
    const ended = new AbortController()
    let read: Promise<Uint8Array | null> | undefined
    confirmAndSignAsGiven.mockImplementation(async (_deps: unknown, job: Job) => {
      read = job.session.readKey(ECDSA, PATH)
      await read
      throw Object.assign(new Error('closed'), { code: 'closed' })
    })
    const signing = seat.call(signCall(ended.signal))
    await vi.waitFor(() => { expect(host.keysTold).toHaveLength(2) })
    expect(host.keysTold[1]?.aborted).toBe(false)
    ended.abort()
    expect(host.keysTold[1]?.aborted, 'the Account was never told the call is over').toBe(true)
    expect(await read).toBeNull()
    await expect(signing).rejects.toMatchObject({ code: 'closed' })
  })
})
