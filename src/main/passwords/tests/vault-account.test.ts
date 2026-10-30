import { describe, expect, it, vi } from 'vitest'
import type { AccountProvider, SignRequest } from '../../../wallet/account.js'
import { accountVerdicts, compatibleAccounts } from '../../../wallet/triage.js'
import { descriptorProblem } from '../../../wallet/descriptor.js'
import { accountOffer, BTC, ECDSA, ETH, freshSources, kindOf, NOSTR, SCHNORR } from '../../../wallet/tests/fixtures.js'
import { VAULT_ACCOUNT_NAME } from '../../integrations/builtins/passwords.js'
import { answerOf, createVaultAccount, entryRequest, isVaultDescriptor, operationOf, PASSWORD_ENTRY, VAULT_ACCOUNT_ID, VAULT_DESCRIPTOR, VAULT_SCHEME } from '../vault-account.js'
import type { EntryOperation } from '../vault-account.js'
import { memoryVault } from '../vault.js'
import type { PasswordVault, VaultState } from '../vault.js'

const ORIGIN = 'https://site.example'
const OTHER = 'https://other.example'
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes))

function rig (state: VaultState = 'ready'): { vault: PasswordVault, account: AccountProvider } {
  const vault = memoryVault(state)
  return { vault, account: createVaultAccount(vault) }
}

async function operate (account: AccountProvider, operation: EntryOperation, accountId = VAULT_ACCOUNT_ID): Promise<unknown> {
  const reply = await account.accountOperate(accountId, entryRequest(VAULT_SCHEME, operation))
  return reply.ok ? decode(reply.signature) : reply
}

describe('the vault Account is not a wallet Account', () => {
  const sources = (): ReturnType<typeof freshSources> => freshSources({
    accounts: [...freshSources().accounts, accountOffer(VAULT_ACCOUNT_ID, [VAULT_DESCRIPTOR], 'builtin:saved-passwords', { type: 'vault', label: VAULT_ACCOUNT_NAME })]
  })

  it('has a descriptor the Account document accepts: symmetric, os-keyring, password-entry, held here, with no key path', () => {
    expect(VAULT_DESCRIPTOR).toMatchObject({
      algorithm: { mode: 'symmetric', scheme: 'os-keyring', capabilities: ['password-entry'] },
      key: { keyList: [], held: 'here' }
    })
    expect(descriptorProblem(VAULT_DESCRIPTOR, kindOf)).toBeNull()
    expect(isVaultDescriptor(VAULT_DESCRIPTOR)).toBe(true)
  })

  it.each([ETH, BTC, NOSTR])('is never placed under %s', (code) => {
    const all = sources()
    expect(compatibleAccounts(all, code).map((entry) => entry.offer.summary.id)).toEqual(['main'])
    const verdict = accountVerdicts(all, code).find((entry) => entry.offer.summary.id === VAULT_ACCOUNT_ID)
    expect(verdict?.ok).toBe(false)
  })

  it('is not one even if a Crypto asked for the vault\'s own scheme with no key path', () => {
    const alone = freshSources({ accounts: [accountOffer(VAULT_ACCOUNT_ID, [VAULT_DESCRIPTOR], 'builtin:saved-passwords')] })
    for (const code of [ETH, BTC, NOSTR]) expect(compatibleAccounts(alone, code)).toEqual([])
    expect(ECDSA).not.toBe(VAULT_SCHEME)
    expect(SCHNORR).not.toBe(VAULT_SCHEME)
  })

  it('is told apart from a coin Account by the capability and the mode, not by its name', () => {
    expect(isVaultDescriptor({ ...VAULT_DESCRIPTOR, algorithm: { ...VAULT_DESCRIPTOR.algorithm, mode: 'asymmetric' } })).toBe(false)
    expect(isVaultDescriptor({ ...VAULT_DESCRIPTOR, algorithm: { ...VAULT_DESCRIPTOR.algorithm, capabilities: ['sign'] } })).toBe(false)
  })

  it('answers its summary as one account that needs no backup, and a locked one when it cannot keep logins', async () => {
    const ready = await rig().account.accountList()
    expect(ready).toEqual([{ id: VAULT_ACCOUNT_ID, providerOrigin: 'builtin', type: 'vault', label: VAULT_ACCOUNT_NAME, createdAt: 0, backedUp: true, state: 'ready' }])
    for (const state of ['unavailable', 'private'] as const) expect((await rig(state).account.accountList())[0]?.state).toBe('locked')
    expect(await rig().account.accountTypes()).toEqual(['vault'])
    expect(await rig().account.getAccountDescriptor(VAULT_ACCOUNT_ID)).toEqual([VAULT_DESCRIPTOR])
    expect(await rig().account.getAccountDescriptor('other')).toEqual([])
  })

  it('gives no key, no cipher and cannot be removed', async () => {
    const { account, vault } = rig()
    await vault.save({ origin: ORIGIN, username: 'ada', password: 'pw' })
    expect(await account.accountGetKey(VAULT_ACCOUNT_ID, { scheme: ECDSA, path: 'm/0' })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.accountGetKey('nope', { scheme: ECDSA, path: 'm/0' })).toEqual({ ok: false, reason: 'unknown-account' })
    const cipher = { scheme: 'nip44-v2' as const, direction: 'encrypt' as const, path: 'm/0', peerPublicKey: new Uint8Array(32), payload: new Uint8Array(2) }
    expect(await account.accountCipher(VAULT_ACCOUNT_ID, cipher)).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.removeAccount(VAULT_ACCOUNT_ID)).toEqual({ ok: false, reason: 'not-removable' })
    expect(await account.removeAccount('nope')).toEqual({ ok: false, reason: 'unknown-account' })
    expect(vault.list()).toHaveLength(1)
  })
})

describe('accountOperate takes the vault\'s own password-entry operations and nothing else', () => {
  const payload = new TextEncoder().encode(JSON.stringify({ op: 'list', origin: ORIGIN }))
  const request = (extra: Partial<SignRequest>): SignRequest => ({ scheme: VAULT_SCHEME, path: '', payloadType: PASSWORD_ENTRY, payload, context: {}, ...extra })

  it('refuses an Ethereum, Bitcoin or Nostr request in every part it could differ in, and operates nothing', async () => {
    const { account, vault } = rig()
    const spy = vi.spyOn(vault, 'list')
    const refused = { ok: false, reason: 'unsupported' }
    expect(await account.accountOperate(VAULT_ACCOUNT_ID, request({ scheme: ECDSA }))).toEqual(refused)
    expect(await account.accountOperate(VAULT_ACCOUNT_ID, request({ scheme: SCHNORR }))).toEqual(refused)
    for (const payloadType of ['eth-transaction', 'btc-psbt', 'nostr-event', 'personal-message', '']) expect(await account.accountOperate(VAULT_ACCOUNT_ID, request({ payloadType }))).toEqual(refused)
    expect(await account.accountOperate(VAULT_ACCOUNT_ID, request({ path: "m/44'/60'/0'/0/0" }))).toEqual(refused)
    expect(await account.accountOperate(VAULT_ACCOUNT_ID, request({ context: { chain: 'ethereum' } }))).toEqual(refused)
    expect(await account.accountOperate(VAULT_ACCOUNT_ID, request({ context: { network: 'mainnet' } }))).toEqual(refused)
    const ethereum = new TextEncoder().encode(JSON.stringify({ nonce: 1, to: '0xeeeeeeee14d718c2b47d9923deab1335e144eeee', value: '1' }))
    expect(await account.accountOperate(VAULT_ACCOUNT_ID, request({ payload: ethereum }))).toEqual(refused)
    expect(spy).not.toHaveBeenCalled()
  })

  it('refuses an account it does not hold, a payload over its size, and a vault that cannot keep logins', async () => {
    expect(await rig().account.accountOperate('nope', request({}))).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await rig().account.accountOperate(VAULT_ACCOUNT_ID, request({ payload: new Uint8Array(VAULT_DESCRIPTOR.context.maxPayloadSize + 1) }))).toEqual({ ok: false, reason: 'payload-too-large' })
    for (const state of ['unavailable', 'private'] as const) expect(await rig(state).account.accountOperate(VAULT_ACCOUNT_ID, request({}))).toEqual({ ok: false, reason: 'locked' })
  })

  it('reads an operation exactly: a field more or less, a value of the wrong kind or size, a web address that is not an origin', () => {
    const read = (value: unknown): EntryOperation | null => operationOf(new TextEncoder().encode(JSON.stringify(value)))
    expect(read({ op: 'list', origin: ORIGIN })).toEqual({ op: 'list', origin: ORIGIN })
    expect(read({ op: 'list', origin: ORIGIN, extra: 1 })).toBeNull()
    expect(read({ op: 'list' })).toBeNull()
    expect(read({ op: 'list', origin: `${ORIGIN}/path` })).toBeNull()
    expect(read({ op: 'list', origin: 'file:///etc/passwd' })).toBeNull()
    expect(read({ op: 'reveal', origin: ORIGIN, id: 'x'.repeat(65) })).toBeNull()
    expect(read({ op: 'reveal', origin: ORIGIN, id: 4 })).toBeNull()
    expect(read({ op: 'save', origin: ORIGIN, username: 'u', password: 'p'.repeat(1025) })).toBeNull()
    expect(read({ op: 'sign', origin: ORIGIN })).toBeNull()
    expect(read({ op: '__proto__' })).toBeNull()
    expect(read([])).toBeNull()
    expect(read(null)).toBeNull()
    expect(operationOf(new Uint8Array([0xff, 0xfe]))).toBeNull()
  })

  it('answers failed, not an exception, when the store throws', async () => {
    const { account, vault } = rig()
    await vault.save({ origin: ORIGIN, username: 'ada', password: 'pw' })
    vi.spyOn(vault, 'reveal').mockRejectedValue(new Error('keyring'))
    const id = vault.list(ORIGIN)[0]?.id ?? ''
    expect(await account.accountOperate(VAULT_ACCOUNT_ID, entryRequest(VAULT_SCHEME, { op: 'reveal', origin: ORIGIN, id }))).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the four operations', () => {
  it('lists the logins of one origin, the most recently used first, then the newest, with no password', async () => {
    vi.useFakeTimers()
    try {
      const { account, vault } = rig()
      vi.setSystemTime(1000)
      await vault.save({ origin: ORIGIN, username: 'ada', password: 'a' })
      vi.setSystemTime(2000)
      await vault.save({ origin: ORIGIN, username: 'grace', password: 'g' })
      await vault.save({ origin: OTHER, username: 'other', password: 'o' })
      const names = async (): Promise<string[]> => ((await operate(account, { op: 'list', origin: ORIGIN })) as Array<{ username: string }>).map((login) => login.username)
      expect(await names()).toEqual(['grace', 'ada'])
      vi.setSystemTime(3000)
      vault.touch?.(vault.list(ORIGIN).find((login) => login.username === 'ada')?.id ?? '')
      expect(await names()).toEqual(['ada', 'grace'])
      expect(JSON.stringify(await operate(account, { op: 'list', origin: ORIGIN }))).not.toMatch(/"password"|"a"|"g"/)
      expect(await operate(account, { op: 'list', origin: 'https://nobody.example' })).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('reveals a login only under the origin it is saved at, and marks it used', async () => {
    const { account, vault } = rig()
    const ada = await vault.save({ origin: ORIGIN, username: 'ada', password: 'pw-ada' })
    const other = await vault.save({ origin: OTHER, username: 'x', password: 'pw-other' })
    expect(await operate(account, { op: 'reveal', origin: ORIGIN, id: ada?.id ?? '' })).toEqual({ username: 'ada', password: 'pw-ada' })
    expect(vault.list(ORIGIN)[0]?.used).toBeGreaterThan(0)
    expect(await operate(account, { op: 'reveal', origin: ORIGIN, id: other?.id ?? '' })).toBeNull()
    expect(await operate(account, { op: 'reveal', origin: OTHER, id: ada?.id ?? '' })).toBeNull()
    expect(await operate(account, { op: 'reveal', origin: ORIGIN, id: 'nope' })).toBeNull()
    expect(vault.list(OTHER)[0]?.used).toBe(0)
  })

  it('does not mark a login used when its password is gone', async () => {
    const { account, vault } = rig()
    const ada = await vault.save({ origin: ORIGIN, username: 'ada', password: 'pw' })
    vi.spyOn(vault, 'reveal').mockResolvedValue(undefined)
    expect(await operate(account, { op: 'reveal', origin: ORIGIN, id: ada?.id ?? '' })).toBeNull()
    expect(vault.list(ORIGIN)[0]?.used).toBe(0)
  })

  it('saves a login, replacing the password of the same origin and user name, and forgets one', async () => {
    const { account, vault } = rig()
    const first = await operate(account, { op: 'save', origin: ORIGIN, username: 'ada', password: 'one' })
    expect(typeof first).toBe('string')
    expect(await operate(account, { op: 'save', origin: ORIGIN, username: 'ada', password: 'two' })).toBe(first)
    expect(vault.list(ORIGIN)).toHaveLength(1)
    expect(await vault.reveal(first as string)).toBe('two')
    expect(await operate(account, { op: 'save', origin: ORIGIN, username: 'grace', password: '' })).toBeNull()
    expect(await operate(account, { op: 'remove', id: first as string })).toBe(true)
    expect(await operate(account, { op: 'remove', id: first as string })).toBe(false)
    expect(vault.list()).toEqual([])
  })
})

describe('answerOf reads a vault\'s reply as strictly as it was asked', () => {
  const bytes = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))
  const login = { id: 'l1', username: 'ada', used: 3 }

  it('keeps the entries of a list that are exactly a login, and nothing a vault adds to one', () => {
    expect(answerOf('list', bytes([login]))).toEqual([login])
    expect(answerOf('list', bytes([login, { ...login, password: 'leak' }, { ...login, id: '' }, { ...login, used: -1 }, { ...login, used: 1.5 }, { id: 'x' }, null, 'row']))).toEqual([login])
    expect(answerOf('list', bytes(Array.from({ length: 300 }, () => login)))).toHaveLength(256)
    expect(answerOf('list', bytes({ 0: login }))).toBeUndefined()
  })

  it('reads a reveal as a user name and password or null, a save as an id or null, a remove as a flag', () => {
    expect(answerOf('reveal', bytes({ username: 'ada', password: 'pw' }))).toEqual({ username: 'ada', password: 'pw' })
    expect(answerOf('reveal', bytes(null))).toBeNull()
    for (const bad of [{ username: 'ada' }, { username: 'ada', password: '' }, { username: 'ada', password: 'pw', extra: 1 }, { username: 4, password: 'pw' }, 'pw', [], { username: 'ada', password: 'p'.repeat(1025) }]) expect(answerOf('reveal', bytes(bad))).toBeUndefined()
    expect(answerOf('save', bytes('l1'))).toBe('l1')
    expect(answerOf('save', bytes(null))).toBeNull()
    for (const bad of ['', 'x'.repeat(65), 4, true, {}]) expect(answerOf('save', bytes(bad))).toBeUndefined()
    expect(answerOf('remove', bytes(true))).toBe(true)
    expect(answerOf('remove', bytes('true'))).toBeUndefined()
  })

  it('reads bytes that are not JSON, or not UTF-8, as no answer', () => {
    expect(answerOf('list', new Uint8Array([0x7b]))).toBeUndefined()
    expect(answerOf('list', new Uint8Array([0xff, 0xfe]))).toBeUndefined()
    expect(answerOf('list', 'not bytes' as unknown as Uint8Array)).toBeUndefined()
  })
})
