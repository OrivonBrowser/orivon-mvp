import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { descriptorProblem, offersCipher } from '../../../wallet/descriptor.js'
import { descriptorServes } from '../../../wallet/compatibility.js'
import { KINDS, ETH_REQUIRES, BTC_REQUIRES, NOSTR_REQUIRES } from '../../../wallet/tests/fixtures.js'
import { keyListMatches } from '../../../wallet/key-list.js'
import type { SignerJob } from '../../../protocols/account-signer/protocol.js'
import { MNEMONIC_DESCRIPTORS, createMnemonicAccount } from '../mnemonic-account.js'
import type { SignerOutcome } from '../signer-supervisor.js'
import { PHRASE_A, make } from './keystore-support.js'

const ECDSA = 'secp256k1-ecdsa'
const SCHNORR = 'secp256k1-schnorr'
const PATH = 'm/44\'/60\'/0\'/0/0'
const PEER = new Uint8Array(32).fill(5)
const ZERO_ENTROPY = '00000000000000000000000000000000'
const OK_KEY: SignerOutcome = { ok: true, result: { kind: 'get-key', publicKey: new Uint8Array(33).fill(2) } }

type Call = { readonly type: 'unlock', readonly accountId: string, readonly entropyHex: string } | { readonly type: 'request', readonly accountId: string, readonly job: SignerJob }

function fakeSigner (answer: (job: SignerJob, calls: Call[]) => SignerOutcome | Promise<SignerOutcome> = () => OK_KEY) {
  const calls: Call[] = []
  const starting = new Set<() => void>()
  const gone = new Set<() => void>()
  let unlock: () => SignerOutcome | Promise<SignerOutcome> = () => ({ ok: true, result: { kind: 'unlock' } })
  return {
    calls,
    setUnlock: (next: typeof unlock): void => { unlock = next },
    fireStarting: (): void => { for (const listener of starting) listener() },
    fireGone: (): void => { for (const listener of gone) listener() },
    signer: {
      unlock: async (accountId: string, entropyHex: string): Promise<SignerOutcome> => { calls.push({ type: 'unlock', accountId, entropyHex }); return await unlock() },
      request: async (accountId: string, job: SignerJob): Promise<SignerOutcome> => { calls.push({ type: 'request', accountId, job }); return await answer(job, calls) },
      onStarting: (listener: () => void): (() => void) => { starting.add(listener); return () => { starting.delete(listener) } },
      onGone: (listener: () => void): (() => void) => { gone.add(listener); return () => { gone.delete(listener) } }
    }
  }
}

async function accountWith (answer?: Parameters<typeof fakeSigner>[0], options: { privateSession?: boolean, allowed?: boolean } = {}) {
  const made = make()
  const created = await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'Main account' })
  if (!created.ok) throw new Error(created.reason)
  const fake = fakeSigner(answer)
  const logged: string[] = []
  const account = createMnemonicAccount({ keystore: made.keystore, signer: fake.signer, privateSession: options.privateSession ?? false, allowedInPrivate: () => options.allowed ?? false, log: (line) => { logged.push(line) } })
  return { ...made, ...fake, account, id: created.account.id, logged }
}

describe('the descriptors', () => {
  it('are valid, hold the key here, and serve the ETH, BTC and NOSTR Cryptos through the key list m/{*}', () => {
    for (const descriptor of MNEMONIC_DESCRIPTORS) {
      expect(descriptorProblem(descriptor, (code) => KINDS[code])).toBeNull()
      expect(descriptor.key).toEqual({ keyList: ['m/{*}'], held: 'here' })
    }
    const serving = (requires: typeof ETH_REQUIRES): boolean => MNEMONIC_DESCRIPTORS.some((descriptor) => descriptorServes(descriptor, requires, (code) => KINDS[code]) === null)
    expect([serving(ETH_REQUIRES), serving(BTC_REQUIRES), serving(NOSTR_REQUIRES)]).toEqual([true, true, true])
    expect(MNEMONIC_DESCRIPTORS.map((descriptor) => [descriptor.algorithm.scheme, descriptor.algorithm.capabilities])).toEqual([[ECDSA, ['sign']], [SCHNORR, ['sign', 'nip44-v2']]])
    expect(MNEMONIC_DESCRIPTORS.map(offersCipher)).toEqual([false, true])
    for (const path of [PATH, 'm/84\'/0\'/0\'/1/3', 'm/44\'/1237\'/7\'/0/0']) expect(keyListMatches(MNEMONIC_DESCRIPTORS[0]?.key.keyList ?? [], path), path).toBe(true)
  })
})

describe('the list', () => {
  it('names each account by what the person reads and the provider, with no key', async () => {
    const { account, id } = await accountWith()
    expect(await account.accountTypes()).toEqual(['mnemonic'])
    expect(await account.accountList()).toEqual([{ id, providerOrigin: 'builtin', type: 'mnemonic', label: 'Main account', createdAt: expect.any(Number), backedUp: false, state: 'ready' }])
    expect(await account.getAccountDescriptor(id)).toEqual(MNEMONIC_DESCRIPTORS)
    expect(await account.getAccountDescriptor('nobody')).toEqual([])
  })

  it('is empty, and answers unknown-account, in a private session where the person did not allow the Account', async () => {
    const { account, id, calls } = await accountWith(undefined, { privateSession: true, allowed: false })
    expect(await account.accountList()).toEqual([])
    expect(await account.getAccountDescriptor(id)).toEqual([])
    expect(await account.accountGetKey(id, { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await account.accountOperate(id, { scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: new Uint8Array(32), context: {} })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await account.accountCipher(id, { scheme: 'nip44-v2', direction: 'encrypt', path: PATH, peerPublicKey: PEER, payload: new Uint8Array(3) })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(calls).toEqual([])
  })

  it('removes nothing: an account is removed where its phrase is shown', async () => {
    const { account, id } = await accountWith()
    expect(await account.removeAccount(id)).toEqual({ ok: false, reason: 'not-removable' })
  })
})

describe('a call', () => {
  it('opens the phrase once, posts its entropy to the signer, and asks again without unlocking while the signer holds it', async () => {
    const { account, id, calls } = await accountWith()
    expect(await account.accountGetKey(id, { scheme: ECDSA, path: PATH })).toEqual({ ok: true, publicKey: new Uint8Array(33).fill(2) })
    expect(await account.accountGetKey(id, { scheme: ECDSA, path: PATH })).toMatchObject({ ok: true })
    expect(calls.map((call) => call.type)).toEqual(['unlock', 'request', 'request'])
    expect(calls[0]).toEqual({ type: 'unlock', accountId: id, entropyHex: ZERO_ENTROPY })
    expect(calls[1]).toEqual({ type: 'request', accountId: id, job: { kind: 'get-key', scheme: ECDSA, path: PATH } })
  })

  it('unlocks once for calls made together', async () => {
    const { account, id, calls, setUnlock } = await accountWith()
    let release: () => void = () => undefined
    setUnlock(async () => { await new Promise<void>((resolve) => { release = resolve }); return { ok: true, result: { kind: 'unlock' } } })
    const together = Promise.all([account.accountGetKey(id, { scheme: ECDSA, path: PATH }), account.accountGetKey(id, { scheme: SCHNORR, path: PATH })])
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    expect((await together).map((result) => result.ok)).toEqual([true, true])
    expect(calls.filter((call) => call.type === 'unlock')).toHaveLength(1)
  })

  it('unlocks again after the signer starts, or after it is gone, because that process holds nothing', async () => {
    const { account, id, calls, fireStarting, fireGone } = await accountWith()
    await account.accountGetKey(id, { scheme: ECDSA, path: PATH })
    fireStarting()
    await account.accountGetKey(id, { scheme: ECDSA, path: PATH })
    fireGone()
    await account.accountGetKey(id, { scheme: ECDSA, path: PATH })
    expect(calls.filter((call) => call.type === 'unlock')).toHaveLength(3)
  })

  it('unlocks and asks once more when the signer says it is locked, and gives up when it says so twice', async () => {
    let locked = 1
    const { account, id, calls } = await accountWith(() => locked-- > 0 ? { ok: false, reason: 'locked' } : OK_KEY)
    expect(await account.accountGetKey(id, { scheme: ECDSA, path: PATH })).toMatchObject({ ok: true })
    expect(calls.map((call) => call.type)).toEqual(['unlock', 'request', 'unlock', 'request'])
    const stubborn = await accountWith(() => ({ ok: false, reason: 'locked' }))
    expect(await stubborn.account.accountGetKey(stubborn.id, { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'locked' })
    expect(stubborn.calls.map((call) => call.type)).toEqual(['unlock', 'request', 'unlock', 'request'])
  })

  it('answers locked, and asks the signer for nothing, while the OS keyring will not open the phrase', async () => {
    const { account, id, calls, keyring } = await accountWith()
    keyring.locked = true
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await account.accountGetKey(id, { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'locked' })
    expect(await account.accountList()).toMatchObject([{ state: 'locked' }])
    expect(calls).toEqual([])
  })

  it('answers failed when the signer cannot be reached, and passes on its own refusals', async () => {
    const down = await accountWith(() => ({ ok: false, reason: 'unavailable' }))
    expect(await down.account.accountGetKey(down.id, { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
    down.setUnlock(() => ({ ok: false, reason: 'unavailable' }))
    down.fireGone()
    expect(await down.account.accountGetKey(down.id, { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
    const refusing = await accountWith(() => ({ ok: false, reason: 'unsupported', detail: 'unproven' }))
    expect(await refusing.account.accountGetKey(refusing.id, { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'unsupported' })
    expect(refusing.logged).toEqual(['[wallet] the signer refused a get-key request: unsupported (unproven)'])
  })
})

describe('a signature', () => {
  const request = (over: Record<string, unknown> = {}): Parameters<ReturnType<typeof createMnemonicAccount>['accountOperate']>[1] =>
    ({ scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: new Uint8Array(32), context: { chain: 'ethereum' }, ...over }) as never

  it('is asked of the signer with the whole payload and the context, and comes back as the signature', async () => {
    const signature = new Uint8Array(65).fill(9)
    const { account, id, calls } = await accountWith(() => ({ ok: true, result: { kind: 'sign', signature } }))
    const payload = Uint8Array.from({ length: 32 }, (_, at) => at)
    expect(await account.accountOperate(id, request({ payload, path: 'm/9\'/0' }))).toEqual({ ok: true, signature })
    expect(calls[1]).toEqual({ type: 'request', accountId: id, job: { kind: 'sign', scheme: ECDSA, path: 'm/9\'/0', payloadType: 'digest-ecdsa', payload, context: { chain: 'ethereum' } } })
  })

  it('names the own indexes of the request to the signer, once each, and none when the request names none', async () => {
    const signature = new Uint8Array(65).fill(9)
    const { account, id, calls } = await accountWith(() => ({ ok: true, result: { kind: 'sign', signature } }))
    await account.accountOperate(id, request({ ownIndexes: [3, 3, 8] }))
    await account.accountOperate(id, request({ ownIndexes: [] }))
    await account.accountOperate(id, request())
    const jobs = calls.slice(1).map((call) => (call as { job: Record<string, unknown> }).job)
    expect(jobs[0]).toMatchObject({ ownIndexes: [3, 8] })
    expect(jobs[1]).not.toHaveProperty('ownIndexes')
    expect(jobs[2]).not.toHaveProperty('ownIndexes')
  })

  it('is refused before the signer is asked when the own indexes are not a short list of indexes, so the signer is not left unanswered', async () => {
    const { account, id, calls } = await accountWith()
    const holed: number[] = []
    holed[1] = 1
    for (const ownIndexes of [holed, new Array<number>(2), 7, [-1], [1.5], [2 ** 31], ['1'], Array.from({ length: 101 }, (_, at) => at)]) expect(await account.accountOperate(id, request({ ownIndexes })), JSON.stringify(ownIndexes).slice(0, 20)).toEqual({ ok: false, reason: 'failed' })
    expect(calls).toEqual([])
  })

  it('is refused before the signer is asked for a scheme, path, payload type or size it does not serve', async () => {
    const { account, id, calls } = await accountWith()
    expect(await account.accountOperate(id, request({ scheme: 'ed25519' }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.accountOperate(id, request({ payloadType: 'made-up' }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.accountOperate(id, request({ payloadType: 'constructor' }))).toEqual({ ok: false, reason: 'unsupported' })
    for (const path of ['m', 'x', '', 'm/044\'', 'm/2147483648']) expect(await account.accountOperate(id, request({ path })), path).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await account.accountOperate(id, request({ payload: new Uint8Array(262_145) }))).toEqual({ ok: false, reason: 'payload-too-large' })
    expect(await account.accountOperate(id, request({ payload: 'text' }))).toEqual({ ok: false, reason: 'failed' })
    expect(await account.accountOperate('nobody', request())).toEqual({ ok: false, reason: 'unknown-account' })
    expect(calls).toEqual([])
  })

  it('refuses a path or a context word longer than the signer reads, so the signer is not left unanswered and ended', async () => {
    const { account, id, calls } = await accountWith()
    const longPath = `m/${Array.from({ length: 600 }, () => '0').join('/')}`
    expect(longPath.length).toBeGreaterThan(1024)
    expect(await account.accountOperate(id, request({ path: longPath }))).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await account.accountOperate(id, request({ context: { chain: 'e'.repeat(65) } }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.accountOperate(id, request({ context: { network: 'n'.repeat(65) } }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.accountGetKey(id, { scheme: ECDSA, path: longPath })).toEqual({ ok: false, reason: 'path-not-served' })
    expect(calls).toEqual([])
  })

  it('names a refusal in words of the signer\'s own in the log, never a payload', async () => {
    const { account, id, logged } = await accountWith(() => ({ ok: false, reason: 'failed', detail: 'unreadable' }))
    await account.accountOperate(id, request({ payload: new TextEncoder().encode('0123456789secret-payload-bytes0123456') }))
    expect(logged).toEqual(['[wallet] the signer refused a sign request: failed (unreadable)'])
  })
})

describe('a cipher call', () => {
  const cipher = (over: Record<string, unknown> = {}): Parameters<ReturnType<typeof createMnemonicAccount>['accountCipher']>[1] =>
    ({ scheme: 'nip44-v2', direction: 'encrypt', path: 'm/44\'/1237\'/0\'/0/0', peerPublicKey: PEER, payload: new TextEncoder().encode('hi'), ...over }) as never

  it('goes to the signer as a nip44 request and comes back as the text for its direction', async () => {
    const output = new TextEncoder().encode('AgQ')
    const { account, id, calls } = await accountWith((job) => ({ ok: true, result: { kind: 'nip44', direction: job.kind === 'nip44' ? job.direction : 'encrypt', output } }))
    expect(await account.accountCipher(id, cipher())).toEqual({ ok: true, direction: 'encrypt', ciphertext: output })
    expect(await account.accountCipher(id, cipher({ direction: 'decrypt', payload: new Uint8Array(200) }))).toEqual({ ok: true, direction: 'decrypt', plaintext: output })
    expect(calls[1]).toMatchObject({ job: { kind: 'nip44', direction: 'encrypt', path: 'm/44\'/1237\'/0\'/0/0' } })
  })

  it('is refused before the signer is asked for another scheme, a peer key of the wrong length, and a payload outside NIP-44\'s limits', async () => {
    const { account, id, calls } = await accountWith()
    expect(await account.accountCipher(id, cipher({ scheme: 'nip04' }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.accountCipher(id, cipher({ direction: 'sign' }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await account.accountCipher(id, cipher({ peerPublicKey: new Uint8Array(33) }))).toEqual({ ok: false, reason: 'failed' })
    expect(await account.accountCipher(id, cipher({ payload: new Uint8Array(0) }))).toEqual({ ok: false, reason: 'failed' })
    expect(await account.accountCipher(id, cipher({ payload: new Uint8Array(65_536) }))).toEqual({ ok: false, reason: 'payload-too-large' })
    expect(await account.accountCipher(id, cipher({ direction: 'decrypt', payload: new Uint8Array(131) }))).toEqual({ ok: false, reason: 'failed' })
    expect(await account.accountCipher(id, cipher({ direction: 'decrypt', payload: new Uint8Array(87_473) }))).toEqual({ ok: false, reason: 'payload-too-large' })
    expect(await account.accountCipher(id, cipher({ path: 'x' }))).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await account.accountCipher(id, cipher({ path: `m/${Array.from({ length: 600 }, () => '0').join('/')}` }))).toEqual({ ok: false, reason: 'path-not-served' })
    expect(calls).toEqual([])
  })

  it('is not answered with a reply of the other direction or another kind', async () => {
    const wrong = await accountWith(() => ({ ok: true, result: { kind: 'nip44', direction: 'decrypt', output: new Uint8Array(3) } }))
    expect(await wrong.account.accountCipher(wrong.id, cipher())).toEqual({ ok: false, reason: 'failed' })
    const other = await accountWith(() => ({ ok: true, result: { kind: 'unlock' } }))
    expect(await other.account.accountCipher(other.id, cipher())).toEqual({ ok: false, reason: 'failed' })
    expect(await other.account.accountGetKey(other.id, { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('a private session that was lent a keystore', () => {
  it('reads the lent file, signs from it when the switch is on, and writes nothing to it', async () => {
    const lender = make()
    await lender.keystore.importPhrase({ phrase: PHRASE_A, label: 'Main account' })
    const lent = join(lender.walletDir, 'keystore.json')
    const before = readFileSync(lent, 'utf8')
    const borrower = make({ privateSession: true, borrowedFrom: lent })
    const fake = fakeSigner()
    const account = createMnemonicAccount({ keystore: borrower.keystore, signer: fake.signer, privateSession: true, allowedInPrivate: () => true })
    const [row] = await account.accountList()
    expect(row?.label).toBe('Main account')
    expect(await account.accountGetKey(row?.id ?? '', { scheme: SCHNORR, path: PATH })).toMatchObject({ ok: true })
    expect(fake.calls[0]).toMatchObject({ type: 'unlock', entropyHex: ZERO_ENTROPY })
    expect(readFileSync(lent, 'utf8')).toBe(before)
    expect(existsSync(borrower.walletDir)).toBe(false)
  })
})
