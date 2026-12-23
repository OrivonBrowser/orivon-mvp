// `CRYPTO_RULES_0_2` as the Bitcoin Crypto answers it when the browser says who asks: the keys it needs, the request it makes, what it risks and what it finishes. The keys are handed over as the
// wallet hands them, at most twice more than the first call, so a test that needs a third round fails.
import { hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { PlainValue } from '../../../../wallet/crypto.js'
import { HASH_TYPE_REFUSAL_WORDS, readPsbt } from '../../../../wallet/btc/psbt-inspect.js'
import { swapRefundPath } from '../../../../wallet/btc/btc-format.js'
import { ECDSA_SCHEME } from '../../../../wallet/btc/btc-paths.js'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { decodePlain, encodePlain } from '../../../../wallet/plain-wire.js'
import { BTC_PSBT, signBtcPayload } from '../../../../wallet/sign-payloads/btc.js'
import type { SignRequest } from '../../../../wallet/account.js'
import { signer } from '../../../../wallet/btc/tests/answer-fixtures.js'
import { BIP84, buildPsbt, funding, MASTER_FINGERPRINT, ownAddress, ownScript, publicKeyAt } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import { swapFixture } from '../../../../wallet/btc/tests/swap-fixtures.js'
import { createBtcRules } from '../provider.js'

const context = { use: async () => null } as never
const rules = createBtcRules({ reader: () => async () => null }) as unknown as Record<string, (...args: unknown[]) => Promise<any>>
const from = { path: BIP84(0), scheme: ECDSA_SCHEME, address: ownAddress(BIP84(0), 'p2wpkh') }
const outside = hex.decode('0014' + '11'.repeat(20))
const spend = (index: number, more: Record<string, unknown> = {}) => ({ script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, path: BIP84(index), fingerprint: MASTER_FINGERPRINT, proof: true, ...more })
const payment = (): Uint8Array => buildPsbt([spend(0)], [{ script: outside, amount: 90_000n }, { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }]).bytes

const operation = (name: string, ...args: PlainValue[]): string => encodePlain({ name, args }, 262_144) as string
const keysFor = (asks: { scheme: string, path: string }[]) => asks.map(({ scheme, path }) => ({ scheme, path, publicKey: publicKeyAt(path) }))

/** `prepare`, then again with the keys it asks for, at most twice more. */
async function prepare (text: string, about: unknown = {}): Promise<{ reply: any, rounds: { scheme: string, path: string }[][] }> {
  const rounds: { scheme: string, path: string }[][] = []
  let keys: ReturnType<typeof keysFor> | null = null
  for (let call = 0; call < 3; call += 1) {
    const reply: any = await rules['prepare']!(context, 'BTC_0_1', text, from, keys, about)
    if (reply.kind !== 'keys') return { reply, rounds }
    rounds.push(reply.keys)
    keys = keysFor(reply.keys)
  }
  throw new Error('asked for keys a third time')
}

const signed = (request: SignRequest): Uint8Array => {
  const made = signBtcPayload(request, signer)
  if (!made.ok) throw new Error(`not signed: ${made.reason}`)
  return made.signature
}
const read = async (request: SignRequest, keys: { scheme: string, path: string }[]) => await rules['read']!(context, 'BTC_0_1', request, keysFor(keys), {}, null)
const finish = async (text: string, reply: any, signature: Uint8Array) => await rules['finish']!(context, 'BTC_0_1', text, reply.carry, signature, keysFor(reply.keys))
const shown = (reading: any): string => `${reading.facts.headline} ${reading.facts.rows.map((row: { value: string }) => row.value).join(' ')}`

describe('a call that needs no Account', () => {
  it('answers the address the site was given, and the lists, the first of them the default', async () => {
    const address = (await prepare(operation('getAddresses'))).reply
    expect(address.kind).toBe('answer')
    expect(decodePlain(address.value, 1000)).toEqual([from.address])
    const lists = (await prepare(operation('getAddressLists'), { lists: [{ id: 'a', label: 'A', format: 'p2wpkh' }, { id: 'b', label: 'B' }] })).reply
    expect(decodePlain(lists.value, 1000)).toEqual([{ id: 'a', label: 'A', format: 'p2wpkh', isDefault: true }, { id: 'b', label: 'B', isDefault: false }])
  })

  it('answers the key of the leg\'s index once it is given it, and nothing for an index that is none', async () => {
    const { reply, rounds } = await prepare(operation('legKey', 4), { internal: true })
    expect(rounds).toEqual([[{ scheme: ECDSA_SCHEME, path: swapRefundPath('mainnet', 4) }]])
    expect(decodePlain(reply.value, 1000)).toEqual(publicKeyAt(swapRefundPath('mainnet', 4)))
    expect((await prepare(operation('legKey', -1))).reply).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('has no function it does not answer', async () => {
    expect((await prepare(operation('swapRefundKey', 1))).reply).toEqual({ ok: false, reason: 'unsupported-operation' })
  })
})

describe('a transaction built over the person\'s own coins', () => {
  const coin = (index: number, sats: number, salt: number) => ({ txid: funding([{ script: ownScript(BIP84(index), 'p2wpkh'), amount: BigInt(sats) }], salt).txid, index: 0, sats, address: ownAddress(BIP84(index), 'p2wpkh') })
  const build = (...coins: PlainValue[]) => operation('buildTransaction', [{ address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', amountSats: 150_000 }], 2, coins)

  it('asks for the receive and the change key of the site\'s index, and builds with the change to the change key', async () => {
    const { reply, rounds } = await prepare(build(coin(0, 200_000, 1)))
    expect(rounds).toEqual([[{ scheme: ECDSA_SCHEME, path: BIP84(0) }, { scheme: ECDSA_SCHEME, path: BIP84(0, 1) }]])
    const built = decodePlain(reply.value, 262_144) as { psbt: Uint8Array, changeAddress: string }
    expect(built.changeAddress).toBe(ownAddress(BIP84(0, 1), 'p2wpkh'))
  })

  it('asks for the payments\' own indexes only when a coin is at neither, and spends it', async () => {
    const { reply, rounds } = await prepare(build(coin(0, 100_000, 1), coin(1, 100_000, 2)), { internal: true, own: [1, 2] })
    expect(rounds).toHaveLength(2)
    expect(rounds[1]?.map((key) => key.path)).toEqual([BIP84(0), BIP84(0, 1), BIP84(1), BIP84(2)])
    expect(readPsbt((decodePlain(reply.value, 262_144) as { psbt: Uint8Array }).psbt)?.inputsLength).toBe(2)
    expect((await prepare(build(coin(0, 200_000, 1)), { internal: true, own: [1, 2] })).rounds).toHaveLength(1)
  })

  it('refuses a coin at an index the wallet did not name, whatever the site says of it', async () => {
    expect((await prepare(build(coin(9, 200_000, 1)))).reply).toEqual({ ok: false, reason: 'bad-arguments' })
    expect((await prepare(build(coin(9, 200_000, 1)), { internal: true, own: [1] })).reply).toEqual({ ok: false, reason: 'bad-arguments' })
  })
})

describe('a payment the Account is to sign', () => {
  it('asks the keys that make the person\'s own scripts, and reads the change as coming back from those keys alone', async () => {
    const psbt = payment()
    const { reply, rounds } = await prepare(operation('signTransaction', psbt))
    expect(rounds).toEqual([])
    expect(reply).toMatchObject({ ok: true, kind: 'sign', asks: 'sign a Bitcoin payment', request: { payloadType: BTC_PSBT, path: BIP84(0) } })
    expect(reply.keys.map((key: { path: string }) => key.path)).toEqual([BIP84(0), BIP84(0, 1)])
    const reading = await read(reply.request, reply.keys)
    expect(reading.risk).toBe(8)
    expect(shown(reading)).toContain('0.00009 BTC comes back to you')
    // With no key given, the transaction's own claim that the change is the person's counts for nothing.
    expect(shown(await read(reply.request, []))).not.toContain('comes back to you')
  })

  it('names only the payments\' indexes an input spends, and shows their coins as coming back', async () => {
    const psbt = buildPsbt([spend(0), spend(1)], [{ script: outside, amount: 190_000n }, { script: ownScript(BIP84(1), 'p2wpkh'), amount: 9_000n }]).bytes
    const { reply } = await prepare(operation('signTransaction', psbt), { internal: true, own: [1, 7] })
    expect(reply.request.ownIndexes).toEqual([1])
    expect(shown(await read(reply.request, reply.keys))).toContain('0.00009 BTC comes back to you')
    expect((await prepare(operation('signTransaction', psbt))).reply.request).not.toHaveProperty('ownIndexes')
  })

  it('refuses, in words of its own and before any request, an input of the person\'s that names a hash type the wallet signs none of', async () => {
    for (const type of [SigHash.NONE, SigHash.SINGLE_ANYONECANPAY]) {
      const psbt = buildPsbt([spend(0, { sighashType: type })], [{ script: outside, amount: 90_000n }]).bytes
      const { reply, rounds } = await prepare(operation('signTransaction', psbt))
      expect(rounds).toHaveLength(1)
      expect(reply).toEqual({ ok: false, reason: 'unavailable', words: HASH_TYPE_REFUSAL_WORDS })
    }
  })

  it('lets through a hash type on an input that is not the person\'s', async () => {
    const psbt = buildPsbt([spend(0), { script: outside, amount: 50_000n, sighashType: SigHash.NONE }], [{ script: outside, amount: 90_000n }]).bytes
    expect((await prepare(operation('signTransaction', psbt))).reply).toMatchObject({ ok: true, kind: 'sign' })
  })

  it('finishes a signed transaction with what it sent and the outpoints it spends', async () => {
    const psbt = payment()
    const { reply } = await prepare(operation('signTransaction', psbt))
    const done = await finish(operation('signTransaction', psbt), reply, signed(reply.request))
    const result = decodePlain(done.result, 262_144) as { txHex: string }
    expect(result.txHex).toMatch(/^0[0-9a-f]+$/)
    const input = readPsbt(psbt)!.getInput(0)
    expect(done.sent).toEqual({ id: expect.stringMatching(/^[0-9a-f]{64}$/), spends: [`${hex.encode(input.txid!)}:${String(input.index)}`] })
  })

  it('says bad-signature of an answer that signed nothing, and failed of a request it cannot judge', async () => {
    const psbt = payment()
    const { reply } = await prepare(operation('signTransaction', psbt))
    expect(await finish(operation('signTransaction', psbt), reply, reply.request.payload)).toEqual({ ok: false, reason: 'bad-signature' })
    expect(await rules['finish']!(context, 'BTC_0_1', operation('signTransaction', psbt), reply.carry, signed(reply.request), [])).toEqual({ ok: false, reason: 'failed' })
  })

  it('refuses a payload whose type and bytes disagree when asked to rate it', async () => {
    const { reply } = await prepare(operation('signTransaction', payment()))
    expect(await rules['read']!(context, 'BTC_0_1', { ...reply.request, payloadType: 'btc-bip322' }, [], {}, null)).toMatchObject({ ok: false })
  })
})

describe('a message', () => {
  it('is rated Medium, finished as the BIP-322 text, and refused as bad-signature when it is not the key\'s', async () => {
    const text = operation('signMessage', 'prove it')
    const { reply } = await prepare(text)
    expect(reply).toMatchObject({ kind: 'sign', asks: 'sign a message', keys: [{ path: BIP84(0) }] })
    expect((await read(reply.request, reply.keys)).risk).toBe(5)
    const done = await finish(text, reply, signed(reply.request))
    expect(typeof decodePlain(done.result, 10_000)).toBe('string')
    expect(done).not.toHaveProperty('sent')
    expect(await finish(text, reply, new Uint8Array(3).fill(7))).toEqual({ ok: false, reason: 'bad-signature' })
  })
})

describe('the later step of a leg, spent through its refund leaf', () => {
  const swap = swapFixture(4)
  const home = ownScript(BIP84(0), 'p2wpkh')
  const text = (payScript: Uint8Array) => operation('signLeafSpend', swap.refund(payScript), 4)

  it('asks the leg\'s key and the payee\'s, signs at the leg\'s path, shows the coins coming back and finishes', async () => {
    const { reply, rounds } = await prepare(text(home), { internal: true })
    expect(rounds).toEqual([[{ scheme: ECDSA_SCHEME, path: swapRefundPath('mainnet', 4) }, { scheme: ECDSA_SCHEME, path: BIP84(0) }]])
    expect(reply).toMatchObject({ kind: 'sign', asks: 'take back the coins of a Lightning payment that did not complete', request: { path: swapRefundPath('mainnet', 4), payloadType: 'btc-swap-refund' } })
    expect(shown(await read(reply.request, reply.keys))).toContain('Take back')
    const done = await finish(text(home), reply, signed(reply.request))
    expect((decodePlain(done.result, 262_144) as { txHex: string }).txHex).toMatch(/^0[0-9a-f]+$/)
    expect(done.sent.spends).toEqual([`${'ab'.repeat(32)}:1`])
  })

  it('signs for no address but the call\'s own or the one the path names, and says bad-signature of a wrong signature', async () => {
    expect((await prepare(text(ownScript(BIP84(1), 'p2wpkh')))).reply).toEqual({ ok: false, reason: 'bad-arguments' })
    expect((await prepare(text(decodeAddress('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')!.script))).reply).toEqual({ ok: false, reason: 'bad-arguments' })
    const { reply } = await prepare(text(home))
    expect(await finish(text(home), reply, reply.request.payload)).toEqual({ ok: false, reason: 'bad-signature' })
  })
})

describe('the shape without `about`, which the browser asks in', () => {
  it('answers the request and the carry alone, the facts alone and the result alone', async () => {
    const psbt = payment()
    const reply = await rules['prepare']!(context, 'BTC_0_1', operation('signTransaction', psbt), from, null, null)
    expect(Object.keys(reply).sort()).toEqual(['carry', 'ok', 'request'])
    expect(Object.keys(await rules['read']!(context, 'BTC_0_1', reply.request, [], null, null)).sort()).toEqual(['facts', 'ok'])
    const done = await rules['finish']!(context, 'BTC_0_1', operation('signTransaction', psbt), reply.carry, signed(reply.request), keysFor([{ scheme: ECDSA_SCHEME, path: BIP84(0) }, { scheme: ECDSA_SCHEME, path: BIP84(0, 1) }]))
    expect(Object.keys(done).sort()).toEqual(['ok', 'result'])
  })
})

describe('the cautions of a reading', () => {
  it('cautions of a fee that is over a tenth of what is sent', async () => {
    const psbt = buildPsbt([spend(0)], [{ script: outside, amount: 90_000n }]).bytes
    const { reply } = await prepare(operation('signTransaction', psbt))
    expect((await read(reply.request, reply.keys)).facts.chips).toContainEqual({ kind: 'caution', text: 'the fee is very high' })
  })
})
