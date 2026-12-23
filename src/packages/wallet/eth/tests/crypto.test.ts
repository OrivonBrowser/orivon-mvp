import { secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { keccak256, parseTransaction } from 'viem'
import { PAYMENTS_PRINCIPAL } from '../../../../broker/policy/principal.js'
import { createSignedBytes } from '../../../../main/wallet/signed-bytes.js'
import { runConformance } from '../../../../standards/conformance.js'
import ethModule from '../../../../standards/official/eth-0-1.json'
import type { StandardModule } from '../../../../standards/module-format.js'
import type { CryptoOperation, CoreCrypto, PlainValue, SigningSource } from '../../../../wallet/crypto.js'
import { encodeTransfer } from '../../../../wallet/eth/eth-token-calls.js'
import { derivePrivateKey } from '../../../../wallet/keys/hd.js'
import { seedFromPhrase } from '../../../../wallet/keys/mnemonic.js'
import { ethDigest, ethPayload, ETH_SCHEME } from '../../../../wallet/sign-payloads/eth.js'
import { signEthPayload } from '../../../../wallet/sign-payloads/eth-sign.js'
import { conformanceKey, ethConformanceInvoke } from '../../../../wallet/eth/conformance.js'
import { createEthCrypto, MAX_NET_READS } from '../crypto.js'
import { ethAnswerHolds } from '../../../../wallet/eth/eth-answer.js'
import { ETH_REQUIRES, MAX_GAS } from '../../../../wallet/eth/eth-code.js'
import type { EthNetCall } from '../../../../wallet/eth/eth-code.js'
import { readEthPayload } from '../../../../wallet/eth/eth-decoder.js'
import { addressOfKey, unsignedOf, vectors } from '../../../../wallet/eth/tests/vector-rows.js'

const module = ethModule as unknown as StandardModule
const KEY = conformanceKey()
const ADDRESS = addressOfKey(KEY)
const FROM: SigningSource = { accountId: 'a', path: 'm/44\'/60\'/0\'/0/0', scheme: ETH_SCHEME, address: ADDRESS }
const PEER = '0x3535353535353535353535353535353535353535'

const netOf = (chainId: number, extra: Record<string, unknown> = {}): EthNetCall => async (fn) => {
  if (fn === 'chainId') return chainId
  if (Object.hasOwn(extra, fn)) return extra[fn]
  throw new Error(`unexpected read ${fn}`)
}

const operation = (name: string, ...args: PlainValue[]): CryptoOperation => ({ name, args })

/** Prepare, sign with the key as an Account would, and finish. */
async function run (crypto: CoreCrypto, call: CryptoOperation, key = KEY): Promise<{ payload: Uint8Array, result: PlainValue }> {
  const prepared = await crypto.prepare(call, FROM)
  if (!prepared.ok) throw new Error(`prepare refused: ${prepared.reason}`)
  const signature = signEthPayload(prepared.request.payloadType, prepared.request.payload, key)
  if (signature === null) throw new Error('the payload is not signable')
  const finished = await crypto.finish(call, prepared.carry, signature)
  if (!finished.ok) throw new Error(`finish refused: ${finished.reason}`)
  return { payload: prepared.request.payload, result: finished.result }
}

const refusal = async (crypto: CoreCrypto, call: CryptoOperation): Promise<string> => {
  const prepared = await crypto.prepare(call, FROM)
  return prepared.ok ? 'prepared' : prepared.reason
}

describe('the Crypto of ETH_0_1 over the vector rows', () => {
  it.each(vectors.messages.map((row) => [row.source.slice(0, 40), row] as const))('signs the message of %s as the row says', async (_, row) => {
    const key = row.privateKey === undefined ? (derivePrivateKey((seedFromPhrase(row.phrase ?? '', '') as { seed: Uint8Array }).seed, row.path ?? '') as Uint8Array) : hexToBytes(row.privateKey)
    const from = { ...FROM, address: addressOfKey(key) }
    const crypto = createEthCrypto({ net: netOf(1) })
    const call = operation('signMessage', hexToBytes(row.messageHex))
    const prepared = await crypto.prepare(call, from)
    if (!prepared.ok) throw new Error(prepared.reason)
    const signature = signEthPayload(prepared.request.payloadType, prepared.request.payload, key)
    const finished = await crypto.finish(call, prepared.carry, signature as Uint8Array)
    expect(finished).toMatchObject({ ok: true })
    expect(bytesToHex((finished as { result: Uint8Array }).result)).toBe(row.signature)
  })

  it.each(vectors.typedData.map((row, index) => [`row ${String(index)}`, row] as const))('signs the typed data of %s as the row says', async (_, row) => {
    const request = row.typedData as { domain: { chainId?: string | number } }
    const crypto = createEthCrypto({ net: netOf(Number(request.domain.chainId ?? 1)) })
    const { payload, result } = await run(crypto, operation('signTypedData', JSON.stringify(row.typedData)))
    expect(bytesToHex(result as Uint8Array)).toBe(row.signature)
    expect(bytesToHex(ethDigest('eth-typed-data', payload) as Uint8Array)).toBe(row.digest)
  })

  it.each(vectors.transactions.filter((row) => row.accessList !== true).map((row) => [row.source.slice(0, 40), row] as const))('signs the transaction of %s as the row says', async (_, row) => {
    const { type, ...fields } = row.fields
    void type
    const argument: Record<string, PlainValue> = { ...fields as Record<string, PlainValue> }
    if (fields.data !== undefined) argument.data = hexToBytes(fields.data)
    const crypto = createEthCrypto({ net: netOf(row.fields.chainId) })
    const key = hexToBytes(row.privateKey)
    const from = { ...FROM, address: addressOfKey(key) }
    const call = operation('signTransaction', argument)
    const prepared = await crypto.prepare(call, from)
    if (!prepared.ok) throw new Error(prepared.reason)
    expect(bytesToHex(ethDigest('eth-transaction', prepared.request.payload) as Uint8Array)).toBe(row.signingHash)
    expect(prepared.request.payload.subarray(1)).toEqual(unsignedOf(row.signedTransaction))
    const finished = await crypto.finish(call, prepared.carry, signEthPayload('eth-transaction', prepared.request.payload, key) as Uint8Array)
    expect(bytesToHex((finished as { result: Uint8Array }).result)).toBe(row.signedTransaction)
    // The name of the send on the chain: the hash of the signed bytes, the one `look` is asked about.
    expect(finished).toMatchObject({ sent: { id: keccak256(`0x${row.signedTransaction}`) } })
    const signed = createSignedBytes()
    signed.finished('ETH_0_1', (finished as { result: Uint8Array }).result, { caller: PAYMENTS_PRINCIPAL, internal: true })
    expect(signed.has('ETH_0_1', hexToBytes(row.signedTransaction))).toBe(true)
  })

  it('hands back a request and a carry and nothing else, so no facts can come from it', async () => {
    const prepared = await createEthCrypto({ net: netOf(1) }).prepare(operation('signMessage', new Uint8Array([1])), FROM)
    expect(Object.keys(prepared).sort()).toEqual(['carry', 'ok', 'request'])
    expect(Object.keys((prepared as { request: object }).request).sort()).toEqual(['context', 'path', 'payload', 'payloadType', 'scheme'])
  })

  it('prepares only payloads the decoder reads, so what is shown is what is signed', async () => {
    const crypto = createEthCrypto({ net: netOf(1) })
    const calls = [
      operation('signMessage', new TextEncoder().encode('Hello')),
      operation('signTypedData', JSON.stringify(vectors.typedData[0]?.typedData)),
      operation('signTransaction', { chainId: 1, nonce: 0, gas: 21000, maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x0', to: PEER, value: '0x1' })
    ]
    for (const call of calls) {
      const prepared = await crypto.prepare(call, FROM)
      if (!prepared.ok) throw new Error(prepared.reason)
      expect(readEthPayload(prepared.request.payload), call.name).not.toBeNull()
      expect(prepared.request.payload[0]).toBe(ethPayload(prepared.request.payloadType as 'eth-transaction', new Uint8Array())[0])
    }
  })
})

describe('the Crypto of ETH_0_1 filling a transaction in', () => {
  const net = (counter: { calls: string[] }, extra: Record<string, unknown> = {}): EthNetCall => async (fn) => {
    counter.calls.push(fn)
    return fn === 'chainId' ? 1 : (extra[fn] ?? { getTransactionCount: 7, estimateGas: 21000, getBlock: { baseFeePerGas: '0x64' }, maxPriorityFeePerGas: '0x5' }[fn])
  }

  it('reads the nonce, the gas and the fees from the network when the page gives none', async () => {
    const counter = { calls: [] as string[] }
    const { payload } = await run(createEthCrypto({ net: net(counter) }), operation('signTransaction', { to: PEER, value: '0x1' }))
    const read = readEthPayload(payload)
    expect(read?.rows).toEqual(expect.arrayContaining([{ label: 'Nonce', value: '7' }, { label: 'Fee', value: 'up to 0.00000000000646 ETH' }]))
    expect(counter.calls.length).toBeLessThanOrEqual(MAX_NET_READS)
  })

  describe('the tip', () => {
    const GWEI = 1_000_000_000n
    /** The fees of the unsigned transaction a prepare handed to the Account, and what the net was asked. */
    async function feesWith (extra: Record<string, unknown>, argument: Record<string, PlainValue> = { to: PEER, value: '0x1' }): Promise<{ tip: bigint, cap: bigint, gas: bigint, calls: string[], history: unknown[][], fee: string | undefined }> {
      const calls: string[] = []
      const history: unknown[][] = []
      const net: EthNetCall = async (fn, args) => {
        calls.push(fn)
        if (fn === 'feeHistory') history.push([...args])
        if (fn === 'feeHistory' && extra.feeHistory instanceof Error) throw extra.feeHistory
        return fn === 'chainId' ? 1 : (extra[fn] ?? { getTransactionCount: 7, estimateGas: 21000, getBlock: { baseFeePerGas: '0x64' }, maxPriorityFeePerGas: '0x5' }[fn])
      }
      const prepared = await createEthCrypto({ net }).prepare(operation('signTransaction', argument), FROM)
      if (!prepared.ok) throw new Error(prepared.reason)
      const parsed = parseTransaction(`0x${bytesToHex(prepared.request.payload.subarray(1))}`)
      const fee = readEthPayload(prepared.request.payload)?.rows.find((row) => row.label === 'Fee')?.value
      return { tip: (parsed as { maxPriorityFeePerGas: bigint }).maxPriorityFeePerGas, cap: (parsed as { maxFeePerGas: bigint }).maxFeePerGas, gas: parsed.gas ?? 0n, calls, history, fee }
    }
    const rewards = (...gwei: number[]): { reward: string[][] } => ({ reward: gwei.map((value) => [`0x${(BigInt(value) * GWEI).toString(16)}`]) })

    it('is what an ordinary transaction paid lately when the page names none: the median over the last ten blocks of each block\'s middle reward', async () => {
      const found = await feesWith({ feeHistory: rewards(1, 2, 3, 4, 5, 6, 7, 8, 9, 10) })
      expect(found.history).toEqual([[10, 'latest', [50]]])
      expect(found.tip).toBe(5_500_000_000n)
      expect(found.cap).toBe(2n * 100n + 5_500_000_000n)
    })

    it('takes the middle value of an odd count of blocks, and is not moved by one block that paid a great deal', async () => {
      expect((await feesWith({ feeHistory: rewards(1, 2, 3, 4, 900) })).tip).toBe(3n * GWEI)
    })

    it('is never below what the node suggests', async () => {
      const found = await feesWith({ maxPriorityFeePerGas: `0x${(2n * GWEI).toString(16)}`, feeHistory: rewards(1, 1, 1, 1, 1, 1, 1, 1, 1, 1) })
      expect(found.tip).toBe(2n * GWEI)
      expect(found.cap).toBe(200n + 2n * GWEI)
    })

    it('shows the fee the new tip makes: the gas at the cap', async () => {
      const low = await feesWith({})
      const raised = await feesWith({ feeHistory: rewards(30, 30, 30, 30, 30, 30, 30, 30, 30, 30) })
      expect(low.fee).toBe('up to 0.00000000000646 ETH')
      expect(raised.cap).toBe(200n + 30n * GWEI)
      expect(raised.fee).toBe('up to 0.000946 ETH')
    })

    it('is the suggestion alone when the network gives no fee history, gives too few blocks, or gives rewards that are not quantities', async () => {
      for (const extra of [
        { feeHistory: new Error('the node has no fee history') },
        { feeHistory: undefined },
        { feeHistory: { oldestBlock: '0xff', baseFeePerGas: ['0x1'], gasUsedRatio: [0.5] } },
        { feeHistory: { reward: null } },
        { feeHistory: rewards(30, 30, 30, 30) },
        { feeHistory: { reward: [['nope'], [7], [], null, 'x', ['-1'], ['0x']] } }
      ]) {
        const found = await feesWith(extra)
        expect(found.tip, JSON.stringify(extra)).toBe(5n)
        expect(found.cap).toBe(205n)
      }
    })

    it('keeps the tip and the cap the page names, and reads no fee history for a tip it named', async () => {
      const named = await feesWith({ feeHistory: rewards(30, 30, 30, 30, 30, 30, 30, 30, 30, 30) }, { to: PEER, maxPriorityFeePerGas: '0x7', maxFeePerGas: '0x99' })
      expect([named.tip, named.cap, named.calls.includes('feeHistory')]).toEqual([7n, 0x99n, false])
      const tipOnly = await feesWith({ feeHistory: rewards(30, 30, 30, 30, 30, 30, 30, 30, 30, 30) }, { to: PEER, maxPriorityFeePerGas: '0x7' })
      expect([tipOnly.tip, tipOnly.cap, tipOnly.calls.includes('feeHistory')]).toEqual([7n, 207n, false])
    })

    it('holds the tip under a cap the page named without one, as far as the node\'s suggestion allows', async () => {
      const capped = await feesWith({ feeHistory: rewards(30, 30, 30, 30, 30, 30, 30, 30, 30, 30) }, { to: PEER, maxFeePerGas: '0x1000' })
      expect([capped.tip, capped.cap]).toEqual([0x1000n, 0x1000n])
      // A cap under the node's own suggestion is what it was before: refused, never raised.
      const counter = { calls: [] as string[] }
      expect(await refusal(createEthCrypto({ net: net(counter, { feeHistory: rewards(30, 30, 30, 30, 30, 30, 30, 30, 30, 30) }) }), operation('signTransaction', { to: PEER, maxFeePerGas: '0x3' }))).toBe('bad-arguments')
    })

    it('reads the network no more than its cap, the fee history included', async () => {
      const found = await feesWith({ feeHistory: rewards(1, 2, 3, 4, 5, 6, 7, 8, 9, 10) })
      expect(found.calls).toEqual(['chainId', 'getTransactionCount', 'estimateGas', 'getBlock', 'maxPriorityFeePerGas', 'feeHistory'])
      expect(found.calls.length).toBeLessThanOrEqual(MAX_NET_READS)
    })
  })

  describe('the gas limit', () => {
    /** The parts of the call a node's answers are made of, as the real calls were measured: the light client's estimate is the gas of a run with no limit. */
    const BARE_ESTIMATE = 36_104
    /** The least limit the same call succeeds at, which is more, since the call inside it is handed 63/64 of what is left. */
    const LEAST_THAT_RUNS = 36_223
    /** The fixture chain: a transaction is mined successfully only when its limit is at least what the call needs. */
    const mined = (gas: bigint): boolean => gas >= BigInt(LEAST_THAT_RUNS)
    const GWEI = 1_000_000_000n

    const gasWith = async (extra: Record<string, unknown>, argument: Record<string, PlainValue> = { to: PEER, value: '0x1' }): Promise<{ gas: bigint, calls: string[], fee: string | undefined }> => {
      const calls: string[] = []
      const net: EthNetCall = async (fn) => {
        calls.push(fn)
        if (fn === 'getBlock' && extra.getBlock instanceof Error) throw extra.getBlock
        return fn === 'chainId' ? 1 : (extra[fn] ?? { getTransactionCount: 7, estimateGas: BARE_ESTIMATE, getBlock: { gasLimit: 60_000_000, baseFeePerGas: '0x64' }, maxPriorityFeePerGas: '0x5' }[fn])
      }
      const prepared = await createEthCrypto({ net }).prepare(operation('signTransaction', argument), FROM)
      if (!prepared.ok) throw new Error(prepared.reason)
      const parsed = parseTransaction(`0x${bytesToHex(prepared.request.payload.subarray(1))}`)
      return { gas: parsed.gas ?? 0n, calls, fee: readEthPayload(prepared.request.payload)?.rows.find((row) => row.label === 'Fee')?.value }
    }

    it('is the estimate and a half more, so a call that needs more than the gas a run of it used is mined', async () => {
      const found = await gasWith({})
      expect(found.gas).toBe(54_156n)
      expect(mined(BigInt(BARE_ESTIMATE))).toBe(false)
      expect(mined(found.gas)).toBe(true)
    })

    it('shows the most the transaction can cost with that limit: the gas at the fee cap', async () => {
      const found = await gasWith({ getBlock: { gasLimit: 60_000_000, baseFeePerGas: `0x${(10n * GWEI).toString(16)}` }, maxPriorityFeePerGas: `0x${GWEI.toString(16)}` })
      // 54,156 gas at a cap of 21 gwei (twice the base fee, and the tip) is 0.001137 ETH, which the sheet rounds up.
      expect(found.fee).toBe('up to 0.00114 ETH')
    })

    it('is held at nine tenths of the block\'s gas limit, and an estimate above that stands', async () => {
      expect((await gasWith({ estimateGas: 30_000, getBlock: { gasLimit: 40_000, baseFeePerGas: '0x64' } })).gas).toBe(36_000n)
      expect((await gasWith({ estimateGas: 38_000, getBlock: { gasLimit: 40_000, baseFeePerGas: '0x64' } })).gas).toBe(38_000n)
    })

    it('is held under what one transaction may ask for', async () => {
      expect((await gasWith({ estimateGas: 12_000_000 })).gas).toBe(16_777_216n)
      expect((await gasWith({ estimateGas: 20_000_000 })).gas).toBe(20_000_000n)
    })

    it('is held by that alone when the block has no gas limit, or the network gave no block for it', async () => {
      expect((await gasWith({ estimateGas: 21_000, getBlock: { baseFeePerGas: '0x64' } })).gas).toBe(31_500n)
      const named = { to: PEER, maxPriorityFeePerGas: '0x7', maxFeePerGas: '0x99' }
      expect((await gasWith({ estimateGas: 21_000, getBlock: new Error('no block') }, named)).gas).toBe(31_500n)
    })

    it('is kept as the page named it, with no estimate and no margin', async () => {
      const found = await gasWith({}, { to: PEER, gas: 50_000 })
      expect(found.gas).toBe(50_000n)
      expect(found.calls).not.toContain('estimateGas')
    })

    it('reads the block once for the limit and the fees together, and only when a limit or a fee is open', async () => {
      expect((await gasWith({})).calls.filter((fn) => fn === 'getBlock')).toHaveLength(1)
      expect((await gasWith({}, { to: PEER, gas: 50_000, maxPriorityFeePerGas: '0x7', maxFeePerGas: '0x99' })).calls).toEqual(['chainId', 'getTransactionCount'])
      expect((await gasWith({}, { to: PEER, maxPriorityFeePerGas: '0x7', maxFeePerGas: '0x99' })).calls).toEqual(['chainId', 'getTransactionCount', 'estimateGas', 'getBlock'])
    })
  })

  it('falls back to a legacy gas price on a network with no base fee', async () => {
    const counter = { calls: [] as string[] }
    const { payload } = await run(createEthCrypto({ net: net(counter, { getBlock: {}, gasPrice: '0x3b9aca00' }) }), operation('signTransaction', { to: PEER }))
    expect(payload[0]).toBe(1)
    expect(payload[1]).toBeGreaterThanOrEqual(0xc0)
  })

  it('refuses when the network cannot answer, and when it answers nonsense', async () => {
    const down: EthNetCall = async () => { throw new Error('offline') }
    expect(await refusal(createEthCrypto({ net: down }), operation('signTransaction', { to: PEER }))).toBe('unavailable')
    const counter = { calls: [] as string[] }
    for (const bad of [{ getTransactionCount: -1 }, { estimateGas: 0 }, { estimateGas: MAX_GAS + 1 }, { getBlock: { baseFeePerGas: 'nope' }, gasPrice: 'nope' }]) {
      expect(await refusal(createEthCrypto({ net: net(counter, bad) }), operation('signTransaction', { to: PEER })), JSON.stringify(bad)).toBe('unavailable')
    }
  })

  it('never reads the network more than its cap, however it is called', async () => {
    let reads = 0
    const greedy: EthNetCall = async (fn) => { reads += 1; return fn === 'chainId' ? 1 : 7 }
    await createEthCrypto({ net: greedy }).prepare(operation('signTransaction', { to: PEER }), FROM)
    expect(reads).toBeLessThanOrEqual(MAX_NET_READS + 1)
  })
})

describe('the Crypto of ETH_0_1 refusing', () => {
  const crypto = createEthCrypto({ net: netOf(1) })
  const full = { chainId: 1, nonce: 0, gas: 21000, maxFeePerGas: '0x2', maxPriorityFeePerGas: '0x1', to: PEER }

  it('an operation it does not have', async () => {
    for (const name of ['personalSign', 'sendTransaction', 'constructor', '__proto__', 'toString']) expect(await refusal(crypto, operation(name, new Uint8Array())), name).toBe('unsupported-operation')
  })

  it('arguments of the wrong kind, number or size', async () => {
    const bad: CryptoOperation[] = [
      operation('signMessage'), operation('signMessage', 'text'), operation('signMessage', new Uint8Array(65_537)), operation('signMessage', new Uint8Array(), new Uint8Array()),
      operation('signTypedData', new Uint8Array()), operation('signTypedData', '{}'), operation('signTypedData', 'not json'),
      operation('signTransaction'), operation('signTransaction', 'a'), operation('signTransaction', [1]),
      operation('signTransaction', { ...full, extra: 1 }), operation('signTransaction', { ...full, gas: -1 }), operation('signTransaction', { ...full, gas: 0 }),
      operation('signTransaction', { ...full, gas: MAX_GAS + 1 }), operation('signTransaction', { ...full, value: '10' }), operation('signTransaction', { ...full, value: `0x${'f'.repeat(65)}` }),
      operation('signTransaction', { ...full, to: '0x12' }), operation('signTransaction', { ...full, data: new Uint8Array(65_537) }), operation('signTransaction', { ...full, maxFeePerGas: '0x0' }),
      operation('signTransaction', { ...full, gasPrice: '0x1' }), operation('signTransaction', { ...full, from: PEER })
    ]
    for (const call of bad) expect(await refusal(crypto, call), JSON.stringify(call, (_, value) => value instanceof Uint8Array ? `bytes ${String(value.length)}` : value)).toBe('bad-arguments')
  })

  it('a transaction or a request for another network than the one the browser uses', async () => {
    expect(await refusal(crypto, operation('signTransaction', { ...full, chainId: 5 }))).toBe('bad-arguments')
    const request = JSON.parse(JSON.stringify(vectors.typedData[1]?.typedData ?? {})) as { domain: { chainId?: unknown } }
    request.domain.chainId = 5
    expect(await refusal(crypto, operation('signTypedData', JSON.stringify(request)))).toBe('bad-arguments')
  })

  it('a transaction that names another sender, and takes one that names the signing account in any case', async () => {
    expect(await refusal(crypto, operation('signTransaction', { ...full, from: PEER }))).toBe('bad-arguments')
    expect(await refusal(crypto, operation('signTransaction', { ...full, from: ADDRESS.toLowerCase() }))).toBe('prepared')
  })
})

describe('the Crypto of ETH_0_1 finishing', () => {
  const crypto = createEthCrypto({ net: netOf(1) })
  const call = operation('signMessage', new TextEncoder().encode('Hello World'))

  async function prepared () {
    const made = await crypto.prepare(call, FROM)
    if (!made.ok) throw new Error(made.reason)
    return made
  }

  it('accepts a signature as 64 bytes, or as 65 with the recovery in either spelling, and answers 27 or 28', async () => {
    const made = await prepared()
    const full = signEthPayload(made.request.payloadType, made.request.payload, KEY) as Uint8Array
    const recovery = full[64] as number
    for (const form of [full.subarray(0, 64), full, Uint8Array.from([...full.subarray(0, 64), 27 + recovery])]) {
      const finished = await crypto.finish(call, made.carry, form)
      const answer = (finished as { result: Uint8Array }).result
      expect(finished).toMatchObject({ ok: true })
      expect(answer.subarray(0, 64)).toEqual(full.subarray(0, 64))
      expect(answer[64]).toBe(27 + recovery)
    }
  })

  it('refuses a signature of another key, a wrong length, a high s and a carry that is missing', async () => {
    const made = await prepared()
    const other = signEthPayload(made.request.payloadType, made.request.payload, hexToBytes('11'.repeat(32))) as Uint8Array
    const full = signEthPayload(made.request.payloadType, made.request.payload, KEY) as Uint8Array
    const highS = Uint8Array.from(full)
    highS.set(hexToBytes((secp256k1.CURVE.n - BigInt(`0x${bytesToHex(full.subarray(32, 64))}`)).toString(16).padStart(64, '0')), 32)
    for (const bad of [other, full.subarray(0, 63), new Uint8Array(66), highS, Uint8Array.from([...full.subarray(0, 64), 5])]) {
      expect(await crypto.finish(call, made.carry, bad)).toEqual({ ok: false, reason: 'bad-signature' })
    }
    expect(await crypto.finish(call, undefined, full)).toEqual({ ok: false, reason: 'failed' })
    expect(await crypto.finish(call, { payload: made.request.payload }, full)).toEqual({ ok: false, reason: 'failed' })
    expect(await crypto.finish(operation('personalSign'), made.carry, full)).toEqual({ ok: false, reason: 'unsupported-operation' })
  })

  it('refuses a carry whose payload is not one of its kinds', async () => {
    const made = await prepared()
    const full = signEthPayload(made.request.payloadType, made.request.payload, KEY) as Uint8Array
    expect(await crypto.finish(operation('signTransaction'), made.carry, full)).toEqual({ ok: false, reason: 'bad-signature' })
  })
})

describe('the check of an Account\'s answer to an Ethereum request', () => {
  const crypto = createEthCrypto({ net: netOf(1) })
  const OTHER_KEY = hexToBytes('11'.repeat(32))

  it('holds for the signature of the payload\'s digest by the key of the address, whichever Crypto prepared the request, and is the one check finish makes', async () => {
    const call = operation('signMessage', new TextEncoder().encode('Hello World'))
    const made = await crypto.prepare(call, FROM)
    if (!made.ok) throw new Error(made.reason)
    const signature = signEthPayload(made.request.payloadType, made.request.payload, KEY) as Uint8Array
    expect(ethAnswerHolds(made.request, ADDRESS, signature)).toBe(true)
    expect(ethAnswerHolds(made.request, ADDRESS, signature.subarray(0, 64))).toBe(true)
    const other = signEthPayload(made.request.payloadType, made.request.payload, OTHER_KEY) as Uint8Array
    expect(ethAnswerHolds(made.request, ADDRESS, other)).toBe(false)
    expect((await crypto.finish(call, made.carry, other)).ok).toBe(false)
  })

  it('refuses another address, another payload, a wrong length and a high s', async () => {
    const made = await crypto.prepare(operation('signMessage', new TextEncoder().encode('Hello World')), FROM)
    if (!made.ok) throw new Error(made.reason)
    const signature = signEthPayload(made.request.payloadType, made.request.payload, KEY) as Uint8Array
    const highS = Uint8Array.from(signature)
    highS.set(hexToBytes((secp256k1.CURVE.n - BigInt(`0x${bytesToHex(signature.subarray(32, 64))}`)).toString(16).padStart(64, '0')), 32)
    expect(ethAnswerHolds(made.request, PEER, signature)).toBe(false)
    expect(ethAnswerHolds({ ...made.request, payload: ethPayload('eth-personal-message', new TextEncoder().encode('another')) }, ADDRESS, signature)).toBe(false)
    for (const bad of [signature.subarray(0, 63), new Uint8Array(66), new Uint8Array(256 * 1024), new Uint8Array(), highS, Uint8Array.from([...signature.subarray(0, 64), 5])]) {
      expect(ethAnswerHolds(made.request, ADDRESS, bad)).toBe(false)
    }
  })

  it('refuses a payload type that is not an Ethereum one, a payload that is not of its type and an address that is not one', async () => {
    const made = await crypto.prepare(operation('signMessage', new TextEncoder().encode('Hello World')), FROM)
    if (!made.ok) throw new Error(made.reason)
    const signature = signEthPayload(made.request.payloadType, made.request.payload, KEY) as Uint8Array
    expect(ethAnswerHolds({ ...made.request, payloadType: 'nostr-event' }, ADDRESS, signature)).toBe(false)
    expect(ethAnswerHolds({ ...made.request, payload: new Uint8Array() }, ADDRESS, signature)).toBe(false)
    expect(ethAnswerHolds(made.request, '', signature)).toBe(false)
    expect(ethAnswerHolds(made.request, 'not an address', signature)).toBe(false)
  })
})

describe('the address of a key', () => {
  it('is spelled in EIP-55 for a compressed or an uncompressed key, and refused for anything else', async () => {
    const crypto = createEthCrypto({ net: netOf(1) })
    const request = { path: FROM.path }
    expect(await crypto.addressFromKey(secp256k1.getPublicKey(KEY, true), request)).toBe(ADDRESS)
    expect(await crypto.addressFromKey(secp256k1.getPublicKey(KEY, false), request)).toBe(ADDRESS)
    expect(await crypto.addressFromKey(new Uint8Array(33), request)).toBeNull()
    expect(await crypto.addressFromKey(new Uint8Array(5), request)).toBeNull()
  })
})

describe('the module run against the Crypto', () => {
  const make = (net: EthNetCall): CoreCrypto => createEthCrypto({ net })

  it('passes every behaviour vector of the module, answers included', async () => {
    const report = await runConformance(module, ethConformanceInvoke(make))
    expect(report.failed).toEqual([])
    // The series and plan groups are the browser's to answer, so a Crypto is held to every vector but those of the two groups.
    const browsers = module.behaviour.vectors.filter((vector) => ['series', 'plan'].includes(module.functions[vector.fn]?.group ?? ''))
    expect(browsers).toHaveLength(8)
    expect(report.skipped).toBe(browsers.length)
    expect(report.ran).toBe(module.behaviour.vectors.length - browsers.length)
    expect(report.passed).toBe(report.ran)
    expect(report.answered).toBeGreaterThanOrEqual(8)
  })

  it('fails a Crypto that gives another address, one that signs another payload and one that accepts a foreign chain', async () => {
    const wrongAddress = (net: EthNetCall): CoreCrypto => ({ ...make(net), addressFromKey: async () => PEER })
    const wrongPayload = (net: EthNetCall): CoreCrypto => {
      const real = make(net)
      return { ...real, prepare: async (call, from) => { const made = await real.prepare(call, from); return made.ok ? { ...made, request: { ...made.request, payload: Uint8Array.from(made.request.payload, (byte, index) => index === made.request.payload.length - 1 ? byte ^ 1 : byte) } } : made } }
    }
    const anyChain = (net: EthNetCall): CoreCrypto => make(async (fn, args) => fn === 'chainId' ? 5 : net(fn, args))
    for (const broken of [wrongAddress, wrongPayload, anyChain]) {
      const report = await runConformance(module, ethConformanceInvoke(broken))
      expect(report.failed.length, broken.name).toBeGreaterThan(0)
    }
  })

  it('runs on the requirements the Crypto states', () => {
    expect(createEthCrypto({ net: netOf(1) }).requires).toEqual(ETH_REQUIRES)
    expect(ETH_REQUIRES).toMatchObject({ scheme: 'secp256k1-ecdsa', capabilities: ['sign'] })
  })
})

describe('a signature of another transaction than the one prepared, by the right key', () => {
  const TOKEN = '0x1111111111111111111111111111111111111111'
  const sent = { to: PEER, value: '0x10', gas: 21_000, maxFeePerGas: '0x59682f00', maxPriorityFeePerGas: '0x3b9aca00', nonce: 5, chainId: 1 }
  const tokens = (to: string, units: bigint): Record<string, PlainValue> => ({ ...sent, to: TOKEN, value: '0x0', gas: 90_000, data: encodeTransfer(to, units) })

  async function prepared (argument: Record<string, PlainValue>) {
    const crypto = createEthCrypto({ net: netOf(argument['chainId'] as number) })
    const call = operation('signTransaction', argument)
    const made = await crypto.prepare(call, FROM)
    if (!made.ok) throw new Error(made.reason)
    return { crypto, call, made }
  }

  it.each<[string, Record<string, PlainValue>, Record<string, PlainValue>]>([
    ['the value', sent, { ...sent, value: '0x1' }],
    ['the recipient', sent, { ...sent, to: '0x3333333333333333333333333333333333333333' }],
    ['the chain', sent, { ...sent, chainId: 5 }],
    ['the nonce', sent, { ...sent, nonce: 6 }],
    ['the fee cap', sent, { ...sent, maxFeePerGas: '0xb2d05e00' }],
    ['added data', sent, { ...sent, data: encodeTransfer(PEER, 1n) }],
    ['the token\'s recipient', tokens(PEER, 25_000_000n), tokens('0x3333333333333333333333333333333333333333', 25_000_000n)],
    ['the token\'s amount', tokens(PEER, 25_000_000n), tokens(PEER, 25_000_001n)]
  ])('is refused when %s moved, and nothing is finished', async (_name, asked, signed) => {
    const original = await prepared(asked)
    const other = await prepared(signed)
    const answer = signEthPayload('eth-transaction', other.made.request.payload, KEY) as Uint8Array
    expect(await original.crypto.finish(original.call, original.made.carry, answer)).toEqual({ ok: false, reason: 'bad-signature' })
  })
})
