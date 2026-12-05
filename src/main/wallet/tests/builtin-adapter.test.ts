import { describe, expect, it, vi } from 'vitest'
import type { SignRequest } from '../../../wallet/account.js'
import type { CoreCrypto } from '../../../wallet/crypto.js'
import { createEthCrypto } from '../../../packages/wallet/eth/crypto.js'
import { createNostrCrypto } from '../../../packages/wallet/nostr/crypto.js'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
import { adaptCoreCrypto } from '../builtin-adapter.js'
import type { DecodeRequest } from '../wallet-decode.js'

const request: SignRequest = { scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', payloadType: 'eth-personal-message', payload: ethPayload('eth-personal-message', new TextEncoder().encode('hello')), context: {} }
const by = { id: 'builtin:test', name: 'Test row' }

describe('a Crypto the browser implements, adapted', () => {
  it('is named as its row and is the browser\'s own words', () => {
    const adapted = adaptCoreCrypto(createNostrCrypto(), { decode: async () => ({ ok: false, reason: 'unavailable' }), by, style: 'sentences' })
    expect(adapted.by).toEqual({ id: 'builtin:test', name: 'Test row', browser: true })
  })

  it('keeps every other member of the Crypto as it is, so its address and its request are its own', async () => {
    const crypto = createNostrCrypto()
    const adapted = adaptCoreCrypto(crypto, { decode: async () => ({ ok: false, reason: 'unavailable' }), by, style: 'sentences' })
    expect(adapted.code).toBe(crypto.code)
    expect(adapted.requires).toBe(crypto.requires)
    expect(await adapted.addressFromKey(new Uint8Array(32).fill(3), { path: 'm/44\'/1237\'/0\'/0/0' })).toBe(await crypto.addressFromKey(new Uint8Array(32).fill(3), { path: 'm/44\'/1237\'/0\'/0/0' }))
  })

  it('reads a request through the decoder of its code, as the facts the sheet has always had of it', async () => {
    const decode = vi.fn<DecodeRequest>(async () => ({ ok: true, facts: 'Sign a message | Message: hello | Warning: a caution' }))
    const adapted = adaptCoreCrypto(createEthCrypto({ net: async () => { throw new Error('no chain') } }), { decode, by, style: 'parts' })
    expect(await adapted.read(request, { eth: { nameChange: undefined } as never })).toEqual({ ok: true, facts: { headline: 'Sign a message', rows: [{ label: 'Message', value: 'hello' }], chips: [{ kind: 'caution', text: 'a caution' }] } })
    expect(decode).toHaveBeenCalledWith('ETH_0_1', request.payload, undefined, expect.anything())
  })

  it('reads the sentences of a code that writes them, and hands the decoder what only the wallet knows', async () => {
    const decode = vi.fn<DecodeRequest>(async () => ({ ok: true, facts: 'Warning: careful. Sign a note.' }))
    const adapted = adaptCoreCrypto(createNostrCrypto(), { decode, by, style: 'sentences' })
    const read = await adapted.read(request, { btc: { owns: () => false } as never })
    expect(read).toMatchObject({ ok: true, facts: { headline: 'Sign a note.', chips: [{ kind: 'caution', text: 'careful' }] } })
    expect(decode.mock.calls[0]?.[2]).toEqual({ owns: expect.any(Function) as unknown })
  })

  it('is unavailable when the decoder reads nothing, and never throws a reader\'s refusal away as facts', async () => {
    const adapted = adaptCoreCrypto(createNostrCrypto(), { decode: async () => ({ ok: false, reason: 'unavailable' }), by, style: 'sentences' })
    expect(await adapted.read(request)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('is a CoreCrypto still, so a Crypto that is no adapter keeps the members of one', () => {
    const crypto: CoreCrypto = createNostrCrypto()
    expect(Object.keys(adaptCoreCrypto(crypto, { decode: async () => ({ ok: false, reason: 'unavailable' }), by, style: 'sentences' }))).toEqual(expect.arrayContaining(['code', 'requires', 'addressFromKey', 'prepare', 'finish', 'by', 'read']))
  })
})
