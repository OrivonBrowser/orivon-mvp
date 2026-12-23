import { describe, expect, it } from 'vitest'
import type { AccountSummary, CipherRequest, CipherResult, KeyRequest, SignRequest, SignResult } from '../account.js'
import { allocateGroup, emptyTriageState, ensureIndex, setSiteChoice } from '../address-groups.js'
import type { AddressListInfo, AddressRange } from '../address-list.js'
import type { CryptoOperation, CryptoRequires, FinishResult, PlainValue, PrepareResult, PreparedOperation, SigningSource } from '../crypto.js'
import { PAYLOAD_TYPES, isPayloadType } from '../../packages/coin-lib/sign-payloads/index.js'
import type { SigningLogEntry } from '../signing-log-entry.js'
import { accountVerdicts, listVerdicts, siteAddressFor } from '../triage.js'
import { BIP84, ETH, ETH_REQUIRES, LEDGER, MNEMONIC, VAULT, freshSources, summary } from './fixtures.js'

/** Every function, symbol or class instance is a thing a channel cannot carry. */
function carries (value: unknown): boolean {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true
  if (value instanceof Uint8Array) return true
  if (Array.isArray(value)) return value.every(carries)
  if (typeof value === 'object') return Object.getPrototypeOf(value) === Object.prototype && Object.values(value as object).every(carries)
  return false
}

function cloned (value: unknown): void {
  expect(carries(value)).toBe(true)
  expect(structuredClone(value)).toEqual(value)
}

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values)

describe('every type that crosses a channel is plain data', () => {
  it('account types', () => {
    const accountSummary: AccountSummary = summary('main')
    const sign: SignRequest = { scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', payloadType: 'eth-transaction', payload: bytes(1, 2, 3), context: { chain: 'ethereum' } }
    const cipher: CipherRequest = { scheme: 'nip44-v2', direction: 'encrypt', path: 'm/44\'/1237\'/0\'/0/0', peerPublicKey: new Uint8Array(32), payload: bytes(104, 105) }
    const key: KeyRequest = { scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0' }
    const signed: SignResult = { ok: true, signature: bytes(9) }
    const refused: SignResult = { ok: false, reason: 'locked' }
    const encrypted: CipherResult = { ok: true, direction: 'encrypt', ciphertext: bytes(65) }
    const decrypted: CipherResult = { ok: true, direction: 'decrypt', plaintext: bytes(104) }
    for (const value of [accountSummary, sign, cipher, key, signed, refused, encrypted, decrypted, ...MNEMONIC, ...LEDGER, ...VAULT]) cloned(value)
  })

  it('crypto types', () => {
    const requires: CryptoRequires = { ...ETH_REQUIRES, chain: 'ethereum', network: 'mainnet' }
    const carry: PlainValue = { nonce: 4, to: 'abc', raw: bytes(1), list: [1, 'a', null, true] }
    const operation: CryptoOperation = { name: 'sendTransaction', args: [{ to: '0x1', value: '10' }, bytes(1)] }
    const source: SigningSource = { accountId: 'main', path: 'm/44\'/60\'/0\'/0/0', scheme: 'secp256k1-ecdsa', address: '0x1' }
    const prepared: PrepareResult = { ok: true, request: { scheme: 'secp256k1-ecdsa', path: source.path, payloadType: 'eth-transaction', payload: bytes(1), context: {} }, carry }
    const failed: PrepareResult = { ok: false, reason: 'bad-arguments' }
    const finished: FinishResult = { ok: true, result: { hash: 'ff' } }
    for (const value of [requires, carry, operation, source, prepared, failed, finished]) cloned(value)
  })

  it('address list types', () => {
    const lists: AddressListInfo[] = [BIP84, { id: 'builtin:watch', code: ETH, label: 'Watched', kind: 'fixed' }]
    const range: AddressRange = { start: 0, count: 20 }
    for (const value of [...lists, range]) cloned(value)
  })

  it('a log line and the triage', () => {
    const entry: SigningLogEntry = { at: 1, principal: 'https://shop.example', accountEntryId: 'builtin:mnemonic', accountId: 'main', kind: 'cipher', operation: 'encrypt', scheme: 'nip44-v2', path: 'm/44\'/1237\'/0\'/0/0', outcome: 'signed' }
    cloned(entry)
    cloned(emptyTriageState())
    const sources = freshSources()
    cloned(sources)
    let state = emptyTriageState()
    const made = allocateGroup(state, { id: 'shop', label: 'Shop', codes: [ETH] })
    if (!made.ok) throw new Error(made.reason)
    const chosen = setSiteChoice(made.state, { principal: 'https://shop.example', code: ETH, groupId: 'shop', accountEntryId: 'builtin:mnemonic', accountId: 'main' })
    if (!chosen.ok) throw new Error(chosen.reason)
    state = chosen.state
    cloned(state)
    const indexed = ensureIndex(state, 'main', ETH)
    if (!indexed.ok) throw new Error(indexed.reason)
    cloned(siteAddressFor(sources, indexed.state, 'https://shop.example', ETH))
    cloned(accountVerdicts(sources, ETH))
    cloned(listVerdicts(sources, ETH))
  })
})

describe('what a type leaves out on purpose', () => {
  it('a prepared operation has no field for facts or hints', () => {
    const request: SignRequest = { scheme: 's', path: 'm', payloadType: 'p', payload: bytes(), context: {} }
    // @ts-expect-error facts are decoded from the payload by the code's decoder, never carried by the Crypto
    const facts: PreparedOperation = { request, facts: [] }
    // @ts-expect-error nor are hints
    const hints: PreparedOperation = { request, hints: [] }
    expect([Object.keys(facts), Object.keys(hints)]).toEqual([['request', 'facts'], ['request', 'hints']])
  })

  it('a log line has no field for a payload, entropy or a text', () => {
    const base: SigningLogEntry = { at: 1, principal: 'p', accountEntryId: 'builtin:mnemonic', accountId: 'a', kind: 'sign', operation: 'o', scheme: 's', path: 'm', outcome: 'signed' }
    // @ts-expect-error a log line never holds the bytes that were signed
    const withPayload: SigningLogEntry = { ...base, payload: bytes() }
    // @ts-expect-error nor the text of a cipher call
    const withText: SigningLogEntry = { ...base, plaintext: 'x' }
    expect(Object.keys(base)).toEqual(['at', 'principal', 'accountEntryId', 'accountId', 'kind', 'operation', 'scheme', 'path', 'outcome'])
    expect(Object.keys(withPayload)).toContain('payload')
    expect(Object.keys(withText)).toContain('plaintext')
  })

  it('an account summary names no key', () => {
    expect(Object.keys(summary('main')).sort()).toEqual(['backedUp', 'createdAt', 'id', 'label', 'providerOrigin', 'state', 'type'])
  })
})

describe('the payload type list', () => {
  it('is the one place a payload type is named, and holds only unique short words', () => {
    expect(new Set(PAYLOAD_TYPES).size).toBe(PAYLOAD_TYPES.length)
    expect(PAYLOAD_TYPES.every((word) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(word))).toBe(true)
    expect(isPayloadType('not-a-type')).toBe(false)
    expect(isPayloadType('constructor')).toBe(false)
  })
})
