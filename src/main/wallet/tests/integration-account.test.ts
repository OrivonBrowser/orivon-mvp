import { describe, expect, it, vi } from 'vitest'
import type { AccountDescriptor, AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { CallScope, SignRequest } from '../../../wallet/account.js'
import { BIP84, BIP86, ownAddress, privateKeyAt as btcKeyAt } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { messagePayload } from '../../../wallet/btc/message-frame.js'
import { compressedPublicKey, xOnlyPublicKey } from '../../../wallet/keys/secp256k1.js'
import { cipher as nip44, conversationKey } from '../../../wallet/nostr/nip44.js'
import { PAYLOAD_HANDLERS } from '../../../wallet/sign-payloads/handlers.js'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ACCOUNT_KEYS_FILE, createAccountKeyPins, scopedPins } from '../account-key-pins.js'
import type { KeyPins } from '../account-key-pins.js'
import { createIntegrationAccount } from '../integration-account.js'
import type { AccountCall } from '../integration-account.js'

const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const OTHER = Uint8Array.from({ length: 32 }, (_unused, at) => at + 90)
const PEER = xOnlyPublicKey(Uint8Array.from({ length: 32 }, (_unused, at) => at + 40))
const DIGEST = Uint8Array.from({ length: 32 }, (_unused, at) => 255 - at)
const ORIGIN = 'https://acct.example'
const PATH = 'm/9\'/0\'/0\'/0/0'
const ECDSA = 'secp256k1-ecdsa'
const SCHNORR = 'secp256k1-schnorr'

const descriptors: readonly AccountDescriptor[] = [
  { algorithm: { mode: 'hd-wallet', scheme: ECDSA, capabilities: ['sign'] }, key: { keyList: ['m/9\'/0\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 1024 } },
  { algorithm: { mode: 'hd-wallet', scheme: SCHNORR, capabilities: ['sign', 'nip44-v2'] }, key: { keyList: ['m/9\'/0\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 2048 } }
]
const declaration: AccountIntegration = { type: 'account', id: 'acct', name: 'Test account', descriptors }
const entry = (over: Partial<IntegrationEntry> = {}): IntegrationEntry =>
  ({ id: `${ORIGIN}#acct`, principal: `integration:${ORIGIN}#acct`, type: 'account', key: 'account', origin: ORIGIN, builtIn: false, name: 'Test account', scope: 'browser', state: 'on', order: 0, declaration, installedAt: 1, ...over }) as IntegrationEntry

interface Behaviour {
  /** The private key the account holds, for tests that need a key of a real address. */
  readonly key?: Uint8Array
  /** Another private key to answer with instead of the account's own. */
  readonly signWith?: Uint8Array
  readonly keyAfterFirst?: Uint8Array
  readonly raw?: Partial<Record<'accountGetKey' | 'accountOperate' | 'accountCipher' | 'accountList' | 'accountTypes', unknown>>
  readonly throws?: boolean
}

/** An Account answering as the host of an integration would, with real signatures from `KEY`. */
function account (behaviour: Behaviour = {}): { call: AccountCall, calls: Array<{ fn: string, args: readonly unknown[], scope: CallScope | undefined }> } {
  const calls: Array<{ fn: string, args: readonly unknown[], scope: CallScope | undefined }> = []
  let keyReads = 0
  const call: AccountCall = async (fn, args, scope) => {
    calls.push({ fn, args, scope })
    if (behaviour.throws === true) throw new Error('down')
    const raw = behaviour.raw?.[fn as keyof NonNullable<Behaviour['raw']>]
    if (raw !== undefined) return raw
    const request = args[1] as SignRequest & { direction?: 'encrypt' | 'decrypt', peerPublicKey?: Uint8Array }
    switch (fn) {
      case 'accountTypes': return ['test']
      case 'accountList': return [{ id: 'one', type: 'test', label: 'Savings', createdAt: 5, backedUp: true, state: 'ready' }]
      case 'accountGetKey': {
        keyReads += 1
        const key = keyReads > 1 && behaviour.keyAfterFirst !== undefined ? behaviour.keyAfterFirst : behaviour.key ?? KEY
        return { ok: true, publicKey: request.scheme === ECDSA ? compressedPublicKey(key) : xOnlyPublicKey(key) }
      }
      case 'accountOperate': {
        const key = behaviour.signWith ?? behaviour.key ?? KEY
        const outcome = await PAYLOAD_HANDLERS.get(request.payloadType)?.(request, { fingerprint: 0, privateKeyAt: () => key.slice() })
        return outcome?.ok === true ? { ok: true, signature: outcome.signature } : { ok: false, reason: 'failed' }
      }
      case 'accountCipher': {
        const output = nip44(KEY, { direction: request.direction ?? 'encrypt', peerPublicKey: request.peerPublicKey ?? PEER, payload: request.payload })
        return request.direction === 'decrypt' ? { ok: true, direction: 'decrypt', plaintext: output } : { ok: true, direction: 'encrypt', ciphertext: output }
      }
      default: return undefined
    }
  }
  return { call, calls }
}

function setup (behaviour: Behaviour = {}, row: IntegrationEntry | null = entry(), pins?: KeyPins) {
  const made = account(behaviour)
  const strike = vi.fn()
  const provider = createIntegrationAccount({ entry: () => row ?? undefined, call: made.call, strike, ...(pins === undefined ? {} : { pins }) })
  return { provider, strike, calls: made.calls }
}

const sign = (over: Partial<SignRequest> = {}): SignRequest => ({ scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: DIGEST, context: {}, ...over })

describe('an installed Account as the wallet sees an Account', () => {
  it('lists its accounts with the registry\'s origin, a cleaned label and only what the standard defines', async () => {
    const { provider } = setup({ raw: { accountList: [
      { id: 'one', type: 'test', label: 'Main account (this computer)', createdAt: 5, backedUp: true, state: 'ready' },
      { id: 'two', type: 'test', label: 'Pay‮me', createdAt: 6, backedUp: false, state: 'locked', providerOrigin: 'builtin' }
    ] } })
    expect(await provider.accountList()).toEqual([
      { id: 'one', providerOrigin: ORIGIN, type: 'test', label: 'Account', createdAt: 5, backedUp: true, state: 'ready' },
      { id: 'two', providerOrigin: ORIGIN, type: 'test', label: 'Pay me', createdAt: 6, backedUp: false, state: 'locked' }
    ])
  })

  it('drops a listed account that is not in shape, one whose id repeats and the lot past the limit, and counts the shape against it', async () => {
    const good = { id: 'one', type: 'test', label: 'a', createdAt: 5, backedUp: true, state: 'ready' }
    const { provider, strike } = setup({ raw: { accountList: [good, { ...good, id: 'one' }, { ...good, id: 'bad id' }, { ...good, state: 'sleeping', id: 'x' }, { ...good, createdAt: -1, id: 'y' }, 5] } })
    expect((await provider.accountList()).map((each) => each.id)).toEqual(['one'])
    expect(strike).toHaveBeenCalledTimes(5)
    expect(await setup({ raw: { accountList: 'many' } }).provider.accountList()).toEqual([])
    const many = Array.from({ length: 80 }, (_unused, at) => ({ ...good, id: `a${String(at)}` }))
    expect(await setup({ raw: { accountList: many } }).provider.accountList()).toHaveLength(64)
  })

  it('answers the descriptors of the declaration it was installed from, never a reply', async () => {
    const { provider, calls } = setup()
    expect(await provider.getAccountDescriptor('one')).toEqual(descriptors)
    expect(calls).toEqual([])
    expect(await provider.getAccountDescriptor('bad id')).toEqual([])
  })

  it('is nothing while its row is off or gone', async () => {
    for (const row of [entry({ state: 'off' }), null]) {
      const { provider, calls } = setup({}, row)
      expect(await provider.accountList()).toEqual([])
      expect(await provider.accountTypes()).toEqual([])
      expect(await provider.getAccountDescriptor('one')).toEqual([])
      expect(await provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'unknown-account' })
      expect(await provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'unknown-account' })
      expect(calls).toEqual([])
    }
  })

  it('cannot remove an account', async () => {
    expect(await setup().provider.removeAccount('one')).toEqual({ ok: false, reason: 'not-removable' })
  })

  it('keeps the types it names to words', async () => {
    expect(await setup().provider.accountTypes()).toEqual(['test'])
    expect(await setup({ raw: { accountTypes: ['ok', 'bad type'] } }).provider.accountTypes()).toEqual([])
  })
})

describe('the public key of an installed Account', () => {
  it('is the key of the curve of its scheme at a path of its key list', async () => {
    const { provider } = setup()
    expect(await provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: true, publicKey: compressedPublicKey(KEY) })
    expect(await provider.accountGetKey('one', { scheme: SCHNORR, path: PATH })).toEqual({ ok: true, publicKey: xOnlyPublicKey(KEY) })
  })

  it('is refused for a scheme or a path its declaration does not list, without asking the Account', async () => {
    const { provider, calls } = setup()
    expect(await provider.accountGetKey('one', { scheme: 'ed25519', path: PATH })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await provider.accountGetKey('one', { scheme: ECDSA, path: 'm/44\'/60\'/0\'/0/0' })).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await provider.accountGetKey('one', { scheme: ECDSA, path: `m/9'/0'/0'/${'1/'.repeat(600)}1` })).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await provider.accountGetKey('bad id', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(calls).toEqual([])
  })

  it.each([
    ['a short key', new Uint8Array(32).fill(2)],
    ['a long key', new Uint8Array(34).fill(2)],
    ['text', 'abcdef'],
    ['a key not on the curve', Uint8Array.from([2, ...new Uint8Array(32).fill(255)])]
  ])('is refused as %s, and counted against the Account', async (_name, publicKey) => {
    const { provider, strike } = setup({ raw: { accountGetKey: { ok: true, publicKey } } })
    expect(await provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
    expect(strike).toHaveBeenCalledOnce()
  })

  it('is refused as another key for a path it answered before, and counted', async () => {
    const { provider, strike } = setup({ keyAfterFirst: OTHER })
    expect((await provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).ok).toBe(true)
    expect(await provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
    expect(strike).toHaveBeenCalledOnce()
    expect((await provider.accountGetKey('one', { scheme: ECDSA, path: 'm/9\'/0\'/0\'/0/1' })).ok).toBe(true)
  })

  it('records that the Account changed a key when it answers another one for a path it answered before', async () => {
    const pins = createAccountKeyPins({ log: () => {} })
    const principal = `integration:${ORIGIN}#acct`
    const first = setup({}, entry(), scopedPins(pins, principal))
    await first.provider.accountGetKey('one', { scheme: 'secp256k1-ecdsa', path: PATH })
    expect(pins.changed(principal)).toBe(false)
    const later = setup({ key: OTHER }, entry(), scopedPins(pins, principal))
    await later.provider.accountGetKey('one', { scheme: 'secp256k1-ecdsa', path: PATH })
    expect(pins.changed(principal)).toBe(true)
  })

  it('is held to the first key across a new provider over the same pins: a restart, a switch off and on, an update of the declaration', async () => {
    const pins = scopedPins(createAccountKeyPins({ log: () => {} }), `integration:${ORIGIN}#acct`)
    const first = setup({}, entry(), pins)
    const given = await first.provider.accountGetKey('one', { scheme: ECDSA, path: PATH })
    expect(given.ok).toBe(true)
    // The same Account, made again over what was held, now answering the attacker's key for the same path.
    const later = setup({ key: OTHER }, entry({ declarationHash: 'a-new-hash' }), pins)
    expect(await later.provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
    expect(later.strike).toHaveBeenCalledWith('answered another public key for a path it answered before')
    expect(await later.provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'failed' })
    // The key it first gave is still the one it is held to.
    const again = setup({}, entry(), pins)
    expect(await again.provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual(given)
    expect(again.strike).not.toHaveBeenCalled()
  })

  it('does not believe a key it could not hold, and asks for no signature over it', async () => {
    const refusing: KeyPins = { get: () => undefined, put: () => false }
    const { provider, strike, calls } = setup({}, entry(), refusing)
    expect(await provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
    expect(await provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'failed' })
    expect(calls.map((call) => call.fn)).toEqual(['accountGetKey', 'accountGetKey'])
    expect(strike).not.toHaveBeenCalled()
  })

  it('answers needs-setup, not a bare failure, for a key it could not hold because the Account is held back, and still a failure for any other reason', async () => {
    const heldBack: KeyPins = { get: () => undefined, put: () => false, heldBack: () => 'the keys saved for this Account cannot be read' }
    const { provider, strike } = setup({}, entry(), heldBack)
    expect(await provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'needs-setup' })
    expect(await provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'needs-setup' })
    expect(strike).not.toHaveBeenCalled()
    const full: KeyPins = { get: () => undefined, put: () => false, heldBack: () => undefined }
    expect(await setup({}, entry(), full).provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
  })

  it('answers needs-setup through the pins of an installed Account whose saved keys this build cannot read', async () => {
    const principal = `integration:${ORIGIN}#acct`
    const dir = mkdtempSync(join(tmpdir(), 'orivon-held-back-'))
    writeFileSync(join(dir, ACCOUNT_KEYS_FILE), `{"version":1,"pins":{${JSON.stringify(principal)}:{"a":"not hex"}},"changed":[]}`)
    const pins = scopedPins(createAccountKeyPins({ dir, log: () => {} }), principal)
    expect(await setup({}, entry(), pins).provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'needs-setup' })
  })

  it('passes the Account\'s own reasons on, and any other word as a failure', async () => {
    expect(await setup({ raw: { accountGetKey: { ok: false, reason: 'locked' } } }).provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'locked' })
    expect(await setup({ raw: { accountGetKey: { ok: false, reason: 'bad-signature' } } }).provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
    expect(await setup({ throws: true }).provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('what an installed Account signs', () => {
  it('is checked against the key read for the path, and returned when it verifies', async () => {
    const { provider, strike } = setup()
    const result = await provider.accountOperate('one', sign())
    expect(result.ok && result.signature).toHaveLength(65)
    const schnorr = await provider.accountOperate('one', sign({ scheme: SCHNORR, payloadType: 'digest-schnorr' }))
    expect(schnorr.ok && schnorr.signature).toHaveLength(64)
    expect(strike).not.toHaveBeenCalled()
  })

  it('reads the key before it lets the Account sign, and with the call it serves', async () => {
    const { provider, calls } = setup()
    const scope: CallScope = { serving: {} }
    await provider.accountOperate('one', sign(), scope)
    expect(calls.map((call) => call.fn)).toEqual(['accountGetKey', 'accountOperate'])
    expect(calls.every((call) => call.scope === scope)).toBe(true)
  })

  it('is refused with the words of a signature that does not match its key, and counted, when the Account signs with another key', async () => {
    const { provider, strike } = setup({ signWith: OTHER })
    expect(await provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'bad-signature' })
    expect(strike).toHaveBeenCalledOnce()
  })

  it('is refused when the Account answers a fresh key at signing with a signature that matches it', async () => {
    const { provider, strike } = setup({ keyAfterFirst: OTHER, signWith: OTHER })
    expect((await provider.accountGetKey('one', { scheme: ECDSA, path: PATH })).ok).toBe(true)
    expect(await provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'failed' })
    expect(strike).toHaveBeenCalledOnce()
  })

  it('is refused for a signature over another payload, a signature of the wrong length and a signature that is not bytes', async () => {
    const wrongPayload = setup({ raw: { accountOperate: { ok: true, signature: await (async () => { const out = await PAYLOAD_HANDLERS.get('digest-ecdsa')?.(sign({ payload: new Uint8Array(32).fill(9) }), { fingerprint: 0, privateKeyAt: () => KEY.slice() }); return out?.ok === true ? out.signature : new Uint8Array() })() } } })
    expect(await wrongPayload.provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'bad-signature' })
    const short = setup({ raw: { accountOperate: { ok: true, signature: new Uint8Array(64) } } })
    expect(await short.provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'failed' })
    const text = setup({ raw: { accountOperate: { ok: true, signature: 'AAAA' } } })
    expect(await text.provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'failed' })
    for (const each of [wrongPayload, short, text]) expect(each.strike).toHaveBeenCalledOnce()
  })

  it('is refused a payload type it cannot verify before the Account is asked, a PSBT included', async () => {
    const { provider, calls } = setup()
    expect(await provider.accountOperate('one', sign({ payloadType: 'btc-psbt' }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await provider.accountOperate('one', sign({ payloadType: 'made-up' }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await provider.accountOperate('one', sign({ scheme: 'ed25519' }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(calls).toEqual([])
  })

  it('is refused a path its key list does not hold, a payload past maxPayloadSize and a chain its descriptor does not name, before the Account is asked', async () => {
    const { provider, calls } = setup()
    expect(await provider.accountOperate('one', sign({ path: 'm/44\'/0\'/0\'/0/0' }))).toEqual({ ok: false, reason: 'path-not-served' })
    const big = ethPayload('eth-personal-message', new Uint8Array(1100))
    expect(await provider.accountOperate('one', sign({ payloadType: 'eth-personal-message', payload: big }))).toEqual({ ok: false, reason: 'payload-too-large' })
    const chained = setup({}, entry({ declaration: { ...declaration, descriptors: [{ ...descriptors[0] as AccountDescriptor, context: { chain: 'ethereum', maxPayloadSize: 1024 } }] } }))
    expect(await chained.provider.accountOperate('one', sign({ context: { chain: 'bitcoin' } }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(calls).toEqual([])
    expect(chained.calls).toEqual([])
  })

  it('is refused a scheme whose descriptor does not list the capability to sign', async () => {
    const readOnly = setup({}, entry({ declaration: { ...declaration, descriptors: [{ ...descriptors[0] as AccountDescriptor, algorithm: { mode: 'hd-wallet', scheme: ECDSA, capabilities: ['read'] } }] } }))
    expect(await readOnly.provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'unsupported' })
  })

  it('passes on the reasons of an Account that will not sign, such as a person who rejected it on a device', async () => {
    expect(await setup({ raw: { accountOperate: { ok: false, reason: 'rejected' } } }).provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'rejected' })
    expect(await setup({ throws: true }).provider.accountOperate('one', sign())).toEqual({ ok: false, reason: 'failed' })
  })

  it('sends the Account the request id\'s worth and nothing of who asks: the arguments of the call and no caller, origin or party', async () => {
    const { provider, calls } = setup()
    await provider.accountOperate('one', sign())
    const sent = calls.find((call) => call.fn === 'accountOperate')
    expect(JSON.stringify(sent?.args, (_key, value: unknown) => value instanceof Uint8Array ? `bytes:${String(value.length)}` : value)).toBe(JSON.stringify(['one', { scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: 'bytes:32', context: {} }]))
  })
})

describe('what an installed Account encrypts and decrypts', () => {
  const encrypt = (over: Record<string, unknown> = {}): never => ({ scheme: 'nip44-v2', direction: 'encrypt', path: PATH, peerPublicKey: PEER, payload: new TextEncoder().encode('hello'), ...over }) as never

  it('answers a payload in the shape of NIP-44 version 2 for encrypt, and text for decrypt', async () => {
    const { provider } = setup()
    const sealed = await provider.accountCipher('one', encrypt())
    expect(sealed.ok && sealed.direction === 'encrypt' && sealed.ciphertext.length).toBeGreaterThan(131)
    const opened = await provider.accountCipher('one', encrypt({ direction: 'decrypt', payload: sealed.ok && sealed.direction === 'encrypt' ? sealed.ciphertext : new Uint8Array() }))
    expect(opened.ok && opened.direction === 'decrypt' && new TextDecoder().decode(opened.plaintext)).toBe('hello')
  })

  it('is refused a peer key that is not 32 bytes or not on the curve, an empty payload and one past maxPayloadSize, before the Account is asked', async () => {
    const { provider, calls } = setup()
    expect(await provider.accountCipher('one', encrypt({ peerPublicKey: new Uint8Array(31) }))).toEqual({ ok: false, reason: 'failed' })
    expect(await provider.accountCipher('one', encrypt({ peerPublicKey: new Uint8Array(32).fill(255) }))).toEqual({ ok: false, reason: 'failed' })
    expect(await provider.accountCipher('one', encrypt({ payload: new Uint8Array() }))).toEqual({ ok: false, reason: 'failed' })
    expect(await provider.accountCipher('one', encrypt({ payload: new Uint8Array(2049) }))).toEqual({ ok: false, reason: 'payload-too-large' })
    expect(await provider.accountCipher('one', encrypt({ scheme: 'nip44-v1' }))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await provider.accountCipher('one', encrypt({ path: 'm/1' }))).toEqual({ ok: false, reason: 'path-not-served' })
    expect(calls).toEqual([])
  })

  it('is refused by an Account whose descriptors do not list nip44-v2', async () => {
    const plain = setup({}, entry({ declaration: { ...declaration, descriptors: [descriptors[0] as AccountDescriptor] } }))
    expect(await plain.provider.accountCipher('one', encrypt())).toEqual({ ok: false, reason: 'unsupported' })
  })

  it.each([
    ['ciphertext that is not a payload', { ok: true, direction: 'encrypt', ciphertext: new TextEncoder().encode('not a payload') }],
    ['a plaintext where a ciphertext was asked for', { ok: true, direction: 'encrypt', plaintext: new Uint8Array(3) }],
    ['the other direction', { ok: true, direction: 'decrypt', plaintext: new Uint8Array(3) }],
    ['both texts', { ok: true, direction: 'encrypt', ciphertext: new Uint8Array(200).fill(65), plaintext: new Uint8Array(3) }]
  ])('is refused as %s, and counted', async (_name, reply) => {
    const { provider, strike } = setup({ raw: { accountCipher: reply } })
    expect(await provider.accountCipher('one', encrypt())).toEqual({ ok: false, reason: 'failed' })
    expect(strike).toHaveBeenCalledOnce()
  })

  it('refuses a decrypted text that is not UTF-8, is empty or is past the limit of NIP-44', async () => {
    const payload = nip44(KEY, { direction: 'encrypt', peerPublicKey: PEER, payload: new TextEncoder().encode('x') })
    for (const plaintext of [Uint8Array.of(0xff, 0xfe), new Uint8Array(), new Uint8Array(65_536).fill(97)]) {
      const { provider, strike } = setup({ raw: { accountCipher: { ok: true, direction: 'decrypt', plaintext } } })
      expect(await provider.accountCipher('one', encrypt({ direction: 'decrypt', payload }))).toEqual({ ok: false, reason: 'failed' })
      expect(strike).toHaveBeenCalledOnce()
    }
    expect(conversationKey(KEY, PEER)).toHaveLength(32)
  })
})

describe('an installed Account that holds saved logins', () => {
  const vault: AccountIntegration = { type: 'account', id: 'vault', name: 'Vault', descriptors: [{ algorithm: { mode: 'symmetric', scheme: 'os-keyring', capabilities: ['password-entry'] }, key: { keyList: [], held: 'here' }, context: { maxPayloadSize: 16_384 } }] }

  it('answers an entry operation as bytes, with nothing to verify and no key read', async () => {
    const answer = new TextEncoder().encode('[]')
    const made = account({ raw: { accountOperate: { ok: true, signature: answer } } })
    const provider = createIntegrationAccount({ entry: () => entry({ declaration: vault }), call: made.call, strike: vi.fn() })
    const request: SignRequest = { scheme: 'os-keyring', path: '', payloadType: 'password-entry', payload: new TextEncoder().encode('{"op":"list","origin":"https://a.example"}'), context: {} }
    expect(await provider.accountOperate('v', request)).toEqual({ ok: true, signature: answer })
    expect(made.calls.map((call) => call.fn)).toEqual(['accountOperate'])
    expect(await provider.accountOperate('v', { ...request, path: 'm/1' })).toEqual({ ok: false, reason: 'path-not-served' })
  })

  it('is not asked for entries by an Account that is not a vault', async () => {
    const { provider, calls } = setup()
    expect(await provider.accountOperate('one', { scheme: ECDSA, path: '', payloadType: 'password-entry', payload: new Uint8Array(2), context: {} })).toEqual({ ok: false, reason: 'unsupported' })
    expect(calls).toEqual([])
  })
})

describe('what an installed Account is told', () => {
  it('is the id, the scheme, the path, the payload and nothing about the caller, the origin or whom the call is for', async () => {
    const { provider, calls } = setup()
    const scope: CallScope = { serving: {} }
    await provider.accountTypes()
    await provider.accountList()
    await provider.accountGetKey('one', { scheme: ECDSA, path: PATH }, scope)
    await provider.accountOperate('one', sign(), scope)
    const sent = Object.fromEntries(calls.filter((call) => call.fn !== 'accountGetKey' || call.args.length > 0).map((call) => [call.fn, call.args]))
    expect(sent['accountTypes']).toEqual([])
    expect(sent['accountList']).toEqual([])
    expect(sent['accountGetKey']).toEqual(['one', { scheme: ECDSA, path: PATH }])
    expect(sent['accountOperate']).toEqual(['one', { scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: DIGEST, context: {} }])
    for (const call of calls) expect(JSON.stringify(call.args, (_key, value: unknown) => value instanceof Uint8Array ? 'bytes' : value)).not.toMatch(/caller|origin|onBehalfOf/)
  })
})

describe('a BIP-322 signature, which is a witness stack and not a fixed-size signature', () => {
  const keyList = ['m/84\'/0\'/0\'/{*}', 'm/86\'/0\'/0\'/{*}']
  const bitcoin = (scheme: string): AccountIntegration => ({
    ...declaration,
    descriptors: [{ algorithm: { mode: 'hd-wallet', scheme, capabilities: ['sign'] }, key: { keyList, held: 'here' }, context: { maxPayloadSize: 1024 } }]
  })

  it.each([
    ['a native SegWit key', ECDSA, BIP84(0), 'p2wpkh' as const],
    ['a Taproot key', SCHNORR, BIP86(0), 'p2tr' as const]
  ])('is accepted for %s and is not counted against the Account', async (_name, scheme, path, kind) => {
    const key = btcKeyAt(path)
    const { provider, strike } = setup({ key }, entry({ declaration: bitcoin(scheme) }))
    const payload = messagePayload(ownAddress(path, kind), new TextEncoder().encode('I own this'))
    const result = await provider.accountOperate('one', { scheme, path, payloadType: 'btc-bip322', payload, context: {} })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.signature.length).not.toBe(scheme === ECDSA ? 65 : 64)
    expect(strike).not.toHaveBeenCalled()
  })

  it('is refused and counted when it is a signature of another message', async () => {
    const path = BIP84(0)
    const key = btcKeyAt(path)
    const other = messagePayload(ownAddress(path, 'p2wpkh'), new TextEncoder().encode('something else'))
    const outcome = await PAYLOAD_HANDLERS.get('btc-bip322')?.({ scheme: ECDSA, path, payloadType: 'btc-bip322', payload: other, context: {} }, { fingerprint: 0, privateKeyAt: () => key.slice() })
    const signature = outcome?.ok === true ? outcome.signature : new Uint8Array()
    const { provider, strike } = setup({ key, raw: { accountOperate: { ok: true, signature } } }, entry({ declaration: bitcoin(ECDSA) }))
    const payload = messagePayload(ownAddress(path, 'p2wpkh'), new TextEncoder().encode('I own this'))
    expect(await provider.accountOperate('one', { scheme: ECDSA, path, payloadType: 'btc-bip322', payload, context: {} })).toEqual({ ok: false, reason: 'bad-signature' })
    expect(strike).toHaveBeenCalledOnce()
  })
})
