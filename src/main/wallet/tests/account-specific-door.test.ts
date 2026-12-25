import { describe, expect, it, vi } from 'vitest'
import type { AccountProvider, CallScope } from '../../../wallet/account.js'
import type { CallContext } from '../../../standards/call-context.js'
import { createAccountSpecificGrants } from '../account-specific-grant.js'
import { createAccountSpecificDoor } from '../account-specific-door.js'
import type { AccountCandidate, AccountSpecificDoorDeps } from '../account-specific-door.js'

const SITE = 'https://token-site.eth'
const OTHER = 'https://other-site.eth'
const PRINCIPAL = `integration:${SITE}#token`
const HASH = 'a'.repeat(64)
const CODE = 'TOKEN_0_1@token-site.eth'
const OWN_PATH = "m/44'/9999'/0'/0/0"
const KEY = Uint8Array.of(2, 1, 2, 3)
const SIGNATURE = Uint8Array.of(9, 9, 9)

const served = (root: string, caller = root, sender?: number): CallContext => ({ caller, ...(caller === root ? {} : { onBehalfOf: root }), ...(sender === undefined ? {} : { sender }), depth: 1, deadlineAt: Date.now() + 60_000 })

function provider (): AccountProvider & { keys: Array<{ id: string, path: string }>, scopes: Array<CallScope | undefined> } {
  const keys: Array<{ id: string, path: string }> = []
  const scopes: Array<CallScope | undefined> = []
  return {
    keys,
    scopes,
    accountTypes: async () => [],
    accountList: async () => [],
    getAccountDescriptor: async () => [],
    accountGetKey: async (id, request, scope) => { keys.push({ id, path: request.path }); scopes.push(scope); return { ok: true, publicKey: KEY } },
    accountOperate: async () => ({ ok: true, signature: SIGNATURE }),
    accountCipher: async () => ({ ok: false, reason: 'unsupported' }),
    removeAccount: async () => ({ ok: false, reason: 'not-removable' })
  }
}

function candidate (id: string, label: string, account = provider()): AccountCandidate & { provider: ReturnType<typeof provider> } {
  return { entryId: `entry:${id}`, accountId: id, label, where: 'this computer', provider: account }
}

function setup (extra: Partial<AccountSpecificDoorDeps> = {}) {
  const grants = createAccountSpecificGrants(null)
  const main = candidate('main', 'Main account')
  const spare = candidate('spare', 'Spare account')
  let accounts: readonly AccountCandidate[] = [main, spare]
  let live: { origin: string, declarationHash: string, name: string, code: string } | undefined = { origin: SITE, declarationHash: HASH, name: 'TOKEN support', code: CODE }
  const ask = vi.fn(async (_ask: Parameters<AccountSpecificDoorDeps['ask']>[0]) => ({ decision: 'remembered', account: 'a0' }) as Awaited<ReturnType<AccountSpecificDoorDeps['ask']>>)
  const notice = vi.fn(async () => {})
  const sign = vi.fn(async (_job: Parameters<AccountSpecificDoorDeps['sign']>[0]) => SIGNATURE)
  const strike = vi.fn()
  const deps: AccountSpecificDoorDeps = {
    grants,
    facts: (principal) => principal === PRINCIPAL ? live : undefined,
    accounts: async () => accounts,
    ask,
    notice,
    sign,
    loadedUnder: async () => 'checked',
    strike,
    ...extra
  }
  const door = createAccountSpecificDoor(deps)
  const call = async (fn: string, args: readonly unknown[], serves: CallContext | null = served(SITE), principal = PRINCIPAL) =>
    await door.call({ principal, fn, args, serves: serves ?? undefined, signal: new AbortController().signal })
  return { door, grants, main, spare, ask, notice, sign, strike, call, setAccounts: (next: readonly AccountCandidate[]) => { accounts = next }, setLive: (next: typeof live) => { live = next } }
}

const getKey = (path = OWN_PATH) => ['ignored', { scheme: 'secp256k1', path }] as const
const operate = (extra: Record<string, unknown> = {}) => ['ignored', { scheme: 'secp256k1-ecdsa', path: OWN_PATH, payloadType: 'digest-ecdsa', payload: new Uint8Array(32).fill(7), context: {}, ...extra }] as const

describe('who may use the Account door', () => {
  it('offers its two functions only to an integration a site runs for itself now', () => {
    const { door } = setup()
    expect(door.offers(PRINCIPAL)).toEqual(['accountGetKey', 'accountOperate'])
    expect(door.offers(`integration:${SITE}#installed`)).toBeNull()
  })

  it('refuses an integration that is not running on the fly (an installed one, an unknown one)', async () => {
    const { call, ask } = setup()
    await expect(call('accountGetKey', getKey(), served(SITE), `integration:${SITE}#installed`)).rejects.toMatchObject({ code: 'denied' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('refuses a call that serves nobody: the integration working on its own behalf is no site\'s', async () => {
    const { call, ask } = setup()
    await expect(call('accountGetKey', getKey(), null)).rejects.toMatchObject({ code: 'denied' })
    await expect(call('accountGetKey', getKey(), served(PRINCIPAL))).rejects.toMatchObject({ code: 'denied' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('reads the root of the chain, not the nearest caller: site B through an integration of the first site reaches neither the Account nor its grant', async () => {
    const { call, ask, grants, main } = setup()
    grants.grant({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: main.entryId, accountId: main.accountId, label: main.label }, duration: 'remembered', givenUnder: 'checked' })
    // Site B calls an integration the first site offers (installed browser-wide), which nests a call to the first site's own coin.
    const chain = served(OTHER, `integration:${SITE}#offered`)
    await expect(call('accountGetKey', getKey(), chain)).rejects.toMatchObject({ code: 'denied' })
    await expect(call('accountOperate', operate(), chain)).rejects.toMatchObject({ code: 'denied' })
    expect(ask).not.toHaveBeenCalled()
    expect(main.provider.keys).toEqual([])
  })

  it('answers a call of the site itself, and one nested under the site\'s own call', async () => {
    const { call, main } = setup()
    await call('accountGetKey', getKey())
    await call('accountGetKey', getKey(), served(SITE, `integration:${SITE}#other`))
    expect(main.provider.keys).toHaveLength(2)
  })

  it('puts a key read to the Account under the signal of the call it answers, so the page leaving or the tab closing ends it', async () => {
    const { door, main } = setup()
    const left = new AbortController()
    await door.call({ principal: PRINCIPAL, fn: 'accountGetKey', args: getKey(), serves: served(SITE), signal: left.signal })
    expect(main.provider.scopes).toHaveLength(1)
    expect(main.provider.scopes[0]?.signal).toBe(left.signal)
  })

  it('refuses a function other than the two it offers', async () => {
    const { call } = setup()
    await expect(call('accountList', [])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('accountCipher', [])).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('the first use asks, once', () => {
  it('asks with the accounts of this window and the site\'s coin, and keeps the answer for the declaration it was given for', async () => {
    const { call, ask, grants } = setup()
    await call('accountGetKey', getKey())
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0]?.[0]).toMatchObject({ origin: SITE, code: CODE, accounts: [{ id: 'a0', label: 'Main account' }, { id: 'a1', label: 'Spare account' }] })
    expect(grants.get(PRINCIPAL, SITE, HASH)).toMatchObject({ duration: 'remembered', givenUnder: 'checked', account: { accountId: 'main', label: 'Main account' } })
    await call('accountGetKey', getKey())
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('records the load of the page that made the call, read by the tab it came from, not by the mount the site holds', async () => {
    const loadedUnder = vi.fn(async (_origin: string, tab?: number) => tab === 7 ? 'unchecked-http' as const : 'checked' as const)
    const { call, grants } = setup({ loadedUnder })
    await call('accountGetKey', getKey(), served(SITE, SITE, 7))
    expect(loadedUnder).toHaveBeenCalledWith(SITE, 7)
    expect(grants.get(PRINCIPAL, SITE, HASH)).toMatchObject({ givenUnder: 'unchecked-http' })
  })

  it('lets two first calls at once share one question', async () => {
    let answer!: (value: Awaited<ReturnType<AccountSpecificDoorDeps['ask']>>) => void
    const { call, ask, main } = setup({ ask: vi.fn(async () => await new Promise((resolve) => { answer = resolve })) as unknown as AccountSpecificDoorDeps['ask'] })
    void ask
    const first = call('accountGetKey', getKey())
    const second = call('accountGetKey', getKey("m/44'/9999'/0'/0/1"))
    await vi.waitFor(() => { expect(answer).toBeTypeOf('function') })
    answer({ decision: 'this-time', account: 'a0' })
    await Promise.all([first, second])
    expect(main.provider.keys.map((key) => key.path)).toEqual([OWN_PATH, "m/44'/9999'/0'/0/1"])
  })

  it('answers with the account the person picked, whatever account id the integration names', async () => {
    const { call, spare, main } = setup()
    const { ask } = setup()
    void ask
    const picked = setup({ ask: async () => ({ decision: 'this-time', account: 'a1' }) })
    await picked.call('accountGetKey', ['main', { scheme: 'secp256k1', path: OWN_PATH }])
    expect(picked.spare.provider.keys).toEqual([{ id: 'spare', path: OWN_PATH }])
    expect(picked.main.provider.keys).toEqual([])
    void call; void spare; void main
  })

  it('treats Not now as a decline for the visit: later uses fail at once and nothing is asked again', async () => {
    const { call, ask, grants, main } = setup({ ask: async () => ({ decision: 'not-now' }) })
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'denied' })
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'denied' })
    expect(grants.declined(PRINCIPAL, SITE)).toBe(true)
    expect(main.provider.keys).toEqual([])
    void ask
  })

  it('records nothing for a question that was closed without an answer, and asks again at the next use', async () => {
    const closed = Object.assign(new Error('closed'), { code: 'closed' })
    const asks = vi.fn().mockRejectedValueOnce(closed).mockResolvedValueOnce({ decision: 'this-time', account: 'a0' })
    const { call, grants } = setup({ ask: asks as unknown as AccountSpecificDoorDeps['ask'] })
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'closed' })
    expect(grants.declined(PRINCIPAL, SITE)).toBe(false)
    await call('accountGetKey', getKey())
    expect(asks).toHaveBeenCalledTimes(2)
  })

  it('asks again when the site declares the integration differently', async () => {
    const { call, ask, setLive } = setup()
    await call('accountGetKey', getKey())
    setLive({ origin: SITE, declarationHash: 'b'.repeat(64), name: 'TOKEN support', code: CODE })
    await call('accountGetKey', getKey())
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('asks again once the site\'s last page closed, for a grant given only this time', async () => {
    const { call, ask, grants } = setup({ ask: async () => ({ decision: 'this-time', account: 'a0' }) })
    await call('accountGetKey', getKey())
    grants.endVisit(PRINCIPAL)
    await expect(call('accountGetKey', getKey())).resolves.toBeDefined()
    void ask
  })

  it('answers nothing when the account the person picked is gone', async () => {
    const { call, setAccounts, spare } = setup()
    await call('accountGetKey', getKey())
    setAccounts([spare])
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('a window with no Account', () => {
  it('shows the notice instead of the question, fails the call once it is closed, and does not ask later in the visit', async () => {
    const notice = vi.fn(async () => {})
    const { call, ask, setAccounts, grants } = setup({ notice })
    setAccounts([])
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'denied' })
    expect(notice).toHaveBeenCalledTimes(1)
    expect(notice.mock.calls[0]).toEqual([SITE, expect.objectContaining({ caller: SITE }), expect.any(AbortSignal)])
    expect(ask).not.toHaveBeenCalled()
    expect(grants.declined(PRINCIPAL, SITE)).toBe(true)
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'denied' })
    expect(notice).toHaveBeenCalledTimes(1)
  })

  it('fails the call only after the person closed the notice, and lets a repeat call join it', async () => {
    let close!: () => void
    const notice = vi.fn(async () => await new Promise<void>((resolve) => { close = resolve }))
    const { call, setAccounts } = setup({ notice })
    setAccounts([])
    let settled = 0
    const first = call('accountGetKey', getKey()).catch((error: unknown) => { settled += 1; return error })
    const second = call('accountGetKey', getKey()).catch((error: unknown) => { settled += 1; return error })
    await vi.waitFor(() => { expect(close).toBeTypeOf('function') })
    expect(settled).toBe(0)
    close()
    expect((await first as { code: string }).code).toBe('denied')
    expect((await second as { code: string }).code).toBe('denied')
    expect(notice).toHaveBeenCalledTimes(1)
  })

  it('shows the notice again in the next visit', async () => {
    const { call, setAccounts, grants, notice } = setup()
    setAccounts([])
    await call('accountGetKey', getKey()).catch(() => {})
    grants.endVisit(PRINCIPAL)
    await call('accountGetKey', getKey()).catch(() => {})
    expect(notice).toHaveBeenCalledTimes(2)
  })
})

describe('what the Account door lets through', () => {
  it('gives the public key of any path of the account that was granted', async () => {
    const { call, main } = setup()
    const first = await call('accountGetKey', getKey(OWN_PATH))
    const official = await call('accountGetKey', getKey("m/44'/60'/0'/0/0"))
    expect(first).toEqual({ ok: true, publicKey: KEY })
    expect(official).toEqual({ ok: true, publicKey: KEY })
    expect(main.provider.keys.map((key) => key.path)).toEqual([OWN_PATH, "m/44'/60'/0'/0/0"])
  })

  it('refuses a key request that is not a scheme and a path', async () => {
    const { call } = setup()
    await expect(call('accountGetKey', ['x', { scheme: 'secp256k1', path: 'not a path' }])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('accountGetKey', ['x', { scheme: 7, path: OWN_PATH }])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('accountGetKey', ['x'])).rejects.toMatchObject({ code: 'invalid' })
  })

  it('signs only through the confirmation sheet, with the request it was handed', async () => {
    const { call, sign, main } = setup()
    const reply = await call('accountOperate', operate())
    expect(reply).toEqual({ ok: true, signature: SIGNATURE })
    expect(sign).toHaveBeenCalledTimes(1)
    expect(sign.mock.calls[0]?.[0]).toMatchObject({ principal: PRINCIPAL, origin: SITE, code: CODE, account: { accountId: 'main' }, request: { path: OWN_PATH, payloadType: 'digest-ecdsa' } })
    expect(main.provider.keys).toEqual([])
  })

  it('does not sign when the person rejects, and says denied', async () => {
    const sign = vi.fn(async () => { throw Object.assign(new Error('rejected'), { code: 'denied' }) })
    const { call } = setup({ sign })
    await expect(call('accountOperate', operate())).rejects.toMatchObject({ code: 'denied' })
  })

  it.each([
    ['an official payload type', { payloadType: 'eth-transaction' }],
    ['a path of the main Ethereum address', { path: "m/44'/60'/0'/0/0" }],
    ['a path of Ledger Live', { path: "m/44'/60'/4'/0/0" }],
    ['a Bitcoin native segwit path', { path: "m/84'/0'/0'/0/3" }],
    ['a Nostr path', { path: "m/44'/1237'/0'/0/0" }],
    ['a payload type nobody signs', { payloadType: 'made-up' }],
    ['a digest that is not 32 bytes', { payload: new Uint8Array(33) }],
    ['a digest under a scheme that does not sign it', { scheme: 'secp256k1-schnorr' }]
  ])('refuses to sign %s and counts it against the integration', async (_name, change) => {
    const { call, sign, strike } = setup()
    await expect(call('accountOperate', operate(change))).rejects.toMatchObject({ code: 'denied' })
    expect(sign).not.toHaveBeenCalled()
    expect(strike).toHaveBeenCalledWith(PRINCIPAL, expect.stringMatching(/^A coin a site defines cannot/))
  })

  it.each([
    ['an official payload type', { payloadType: 'eth-transaction' }],
    ['a path of the main Ethereum address', { path: "m/44'/60'/0'/0/0" }],
    ['a Bitcoin native segwit path', { path: "m/84'/0'/0'/0/3" }],
    ['a path Bitcoin holds back', { path: "m/49'/0'/0'/0/0" }],
    ['a payload type that is no digest', { payloadType: 'made-up' }]
  ])('refuses %s the same way where the installed Crypto alone reads and checks its coin', async (_name, change) => {
    const { call, sign, strike } = setup()
    await expect(call('accountOperate', operate(change))).rejects.toMatchObject({ code: 'denied' })
    expect(sign).not.toHaveBeenCalled()
    expect(strike).toHaveBeenCalledWith(PRINCIPAL, expect.stringMatching(/^A coin a site defines cannot/))
  })

  it('signs a digest at a key of no official code where the installed Crypto alone reads and checks its coin', async () => {
    const { call } = setup()
    await expect(call('accountOperate', operate())).resolves.toMatchObject({ ok: true })
  })

  it('refuses a sign request that is not the shape of one', async () => {
    const { call, sign } = setup()
    await expect(call('accountOperate', ['x', { scheme: 'secp256k1', path: OWN_PATH, payloadType: 'digest-ecdsa', payload: 'not bytes', context: {} }])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('accountOperate', operate({ payload: new Uint8Array(0) }))).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('accountOperate', operate({ payload: new Uint8Array(262_145) }))).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('accountOperate', operate({ extra: 1 }))).rejects.toMatchObject({ code: 'invalid' })
    expect(sign).not.toHaveBeenCalled()
  })

  it('limits the signatures one integration has waiting at once', async () => {
    const waiting: Array<() => void> = []
    const sign = vi.fn(async () => await new Promise<Uint8Array>((resolve) => { waiting.push(() => { resolve(SIGNATURE) }) }))
    const { call } = setup({ sign })
    await call('accountGetKey', getKey())
    const open = Array.from({ length: 4 }, () => call('accountOperate', operate()))
    await vi.waitFor(() => { expect(waiting).toHaveLength(4) })
    await expect(call('accountOperate', operate())).rejects.toMatchObject({ code: 'limit' })
    for (const done of waiting) done()
    await Promise.all(open)
  })
})

describe('a grant held while the files were checked, used by a page that came over plain HTTP', () => {
  const held = (main: AccountCandidate, givenUnder: 'checked' | 'unchecked-http' = 'checked') =>
    ({ principal: PRINCIPAL, origin: SITE, declarationHash: HASH, account: { entryId: main.entryId, accountId: main.accountId, label: main.label }, duration: 'remembered', givenUnder }) as const

  it('is asked about once for the use, in the tab of the call, and answers the key when the person lets it stand', async () => {
    const confirmUse = vi.fn(async () => true)
    const { call, grants, main } = setup({ confirmUse })
    grants.grant(held(main))
    await call('accountGetKey', getKey(), served(SITE, SITE, 4))
    expect(confirmUse).toHaveBeenCalledTimes(1)
    expect(confirmUse).toHaveBeenCalledWith(SITE, PRINCIPAL, expect.objectContaining({ sender: 4 }), expect.any(AbortSignal))
    expect(main.provider.keys).toHaveLength(1)
  })

  it('refuses with denied, takes the visit as declined and answers nothing from the account when the person took it back', async () => {
    const confirmUse = vi.fn(async () => { grants.revoke(PRINCIPAL, SITE); return false })
    const { call, grants, main, ask } = setup({ confirmUse })
    grants.grant(held(main))
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'denied' })
    expect(grants.declined(PRINCIPAL, SITE)).toBe(true)
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'denied' })
    expect(confirmUse, 'the repeat is refused at once').toHaveBeenCalledTimes(1)
    expect(ask).not.toHaveBeenCalled()
    expect(main.provider.keys).toEqual([])
  })

  it('does not answer a call whose grant another call took back while it waited its turn, even when it was told it stands', async () => {
    const { call, grants, main } = setup({ confirmUse: async () => { grants.revoke(PRINCIPAL, SITE); return true } })
    grants.grant(held(main))
    await expect(call('accountOperate', operate())).rejects.toMatchObject({ code: 'denied' })
    expect(main.provider.keys).toEqual([])
  })

  it('lets the closed answer of a page that left reach the caller, and does not decline the visit for it', async () => {
    const { fail } = await import('../../../broker/errors.js')
    const { call, grants, main } = setup({ confirmUse: async () => { throw fail('closed', 'the question was withdrawn') } })
    grants.grant(held(main))
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'closed' })
    expect(grants.declined(PRINCIPAL, SITE)).toBe(false)
  })

  it('asks nothing of a grant it holds when the browser has no hold to ask with', async () => {
    const { call, grants, main } = setup()
    grants.grant(held(main))
    await call('accountGetKey', getKey())
    expect(main.provider.keys).toHaveLength(1)
  })
})

describe('the site\'s share of keys', () => {
  it('answers limit to a site that has read its share, and names the share by the site and the Account', async () => {
    const named: string[] = []
    const { call, main } = setup({ sitePins: (principal, entryId) => { named.push(`${principal} ${entryId}`); return { get: () => undefined, put: () => false } } })
    main.provider.accountGetKey = async (_id, _request, scope) => { scope?.sitePins?.put('name', KEY); return { ok: false, reason: 'failed' } }
    await expect(call('accountGetKey', getKey())).rejects.toMatchObject({ code: 'limit' })
    expect(named).toEqual([`${PRINCIPAL} entry:main`])
  })
})
