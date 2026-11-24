import { secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { runConformance } from '../../../standards/conformance.js'
import ethModule from '../../../standards/official/eth-0-1.json'
import type { StandardModule } from '../../../standards/module-format.js'
import type { CryptoOperation, CryptoProvider, PlainValue, SigningSource } from '../../crypto.js'
import { listFits } from '../../compatibility.js'
import { derivePrivateKey } from '../../keys/hd.js'
import { seedFromPhrase } from '../../keys/mnemonic.js'
import { ethDigest, ethPayload, ETH_SCHEME } from '../../sign-payloads/eth.js'
import { signEthPayload } from '../../sign-payloads/eth-sign.js'
import { conformanceKey, ethConformanceInvoke } from '../conformance.js'
import { ETH_ADDRESS_LISTS } from '../eth-address-lists.js'
import { createEthCrypto, ethAnswerHolds, ETH_REQUIRES, MAX_GAS, MAX_NET_READS } from '../eth-crypto.js'
import type { EthNetCall } from '../eth-crypto.js'
import { readEthPayload } from '../eth-decoder.js'
import { addressOfKey, unsignedOf, vectors } from './vector-rows.js'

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
async function run (crypto: CryptoProvider, call: CryptoOperation, key = KEY): Promise<{ payload: Uint8Array, result: PlainValue }> {
  const prepared = await crypto.prepare(call, FROM)
  if (!prepared.ok) throw new Error(`prepare refused: ${prepared.reason}`)
  const signature = signEthPayload(prepared.request.payloadType, prepared.request.payload, key)
  if (signature === null) throw new Error('the payload is not signable')
  const finished = await crypto.finish(call, prepared.carry, signature)
  if (!finished.ok) throw new Error(`finish refused: ${finished.reason}`)
  return { payload: prepared.request.payload, result: finished.result }
}

const refusal = async (crypto: CryptoProvider, call: CryptoOperation): Promise<string> => {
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
    expect(read?.rows).toEqual(expect.arrayContaining([{ label: 'Nonce', value: '7' }, { label: 'Fee', value: 'up to 0.00000000000431 ETH' }]))
    expect(counter.calls.length).toBeLessThanOrEqual(MAX_NET_READS)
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
      expect(await crypto.finish(call, made.carry, bad)).toEqual({ ok: false, reason: 'failed' })
    }
    expect(await crypto.finish(call, undefined, full)).toEqual({ ok: false, reason: 'failed' })
    expect(await crypto.finish(call, { payload: made.request.payload }, full)).toEqual({ ok: false, reason: 'failed' })
    expect(await crypto.finish(operation('personalSign'), made.carry, full)).toEqual({ ok: false, reason: 'unsupported-operation' })
  })

  it('refuses a carry whose payload is not one of its kinds', async () => {
    const made = await prepared()
    const full = signEthPayload(made.request.payloadType, made.request.payload, KEY) as Uint8Array
    expect(await crypto.finish(operation('signTransaction'), made.carry, full)).toEqual({ ok: false, reason: 'failed' })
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
  const make = (net: EthNetCall): CryptoProvider => createEthCrypto({ net })

  it('passes every behaviour vector of the module, answers included', async () => {
    const report = await runConformance(module, ethConformanceInvoke(make))
    expect(report.failed).toEqual([])
    // The series group is the browser's to answer, so a Crypto is held to every vector but the group's own.
    const series = module.behaviour.vectors.filter((vector) => module.functions[vector.fn]?.group === 'series')
    expect(series).toHaveLength(4)
    expect(report.skipped).toBe(series.length)
    expect(report.ran).toBe(module.behaviour.vectors.length - series.length)
    expect(report.passed).toBe(report.ran)
    expect(report.answered).toBeGreaterThanOrEqual(8)
  })

  it('fails a Crypto that gives another address, one that signs another payload and one that accepts a foreign chain', async () => {
    const wrongAddress = (net: EthNetCall): CryptoProvider => ({ ...make(net), addressFromKey: async () => PEER })
    const wrongPayload = (net: EthNetCall): CryptoProvider => {
      const real = make(net)
      return { ...real, prepare: async (call, from) => { const made = await real.prepare(call, from); return made.ok ? { ...made, request: { ...made.request, payload: Uint8Array.from(made.request.payload, (byte, index) => index === made.request.payload.length - 1 ? byte ^ 1 : byte) } } : made } }
    }
    const anyChain = (net: EthNetCall): CryptoProvider => make(async (fn, args) => fn === 'chainId' ? 5 : net(fn, args))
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

describe('the Address lists of Ethereum', () => {
  it('sit inside what the Crypto requires, with the path of each wallet family', () => {
    expect(ETH_ADDRESS_LISTS.map((list) => list.pathTemplate)).toEqual(['m/44\'/60\'/0\'/0/{i}', 'm/44\'/60\'/{i}\'/0/0', 'm/44\'/60\'/0\'/{i}'])
    for (const list of ETH_ADDRESS_LISTS) expect(listFits(list, ETH_REQUIRES), list.id).toMatchObject({ ok: true })
    expect(new Set(ETH_ADDRESS_LISTS.map((list) => list.id)).size).toBe(3)
    expect(new Set(ETH_ADDRESS_LISTS.map((list) => list.code))).toEqual(new Set(['ETH_0_1']))
  })

  it.each(vectors.lists.filter((row) => row.list !== undefined).map((row) => [`${row.list ?? ''} ${row.path}`, row] as const))('give the address the row names at %s', async (_, row) => {
    const list = ETH_ADDRESS_LISTS.find((candidate) => candidate.id === `builtin:${row.list ?? ''}`)
    expect(list, row.list).toBeDefined()
    const index = [0, 1, 2, 3].find((candidate) => list?.pathTemplate.replace('{i}', String(candidate)) === row.path)
    expect(index, `an index of ${list?.pathTemplate ?? ''} gives ${row.path}`).toBeDefined()
    const seed = (seedFromPhrase(row.phrase, '') as { seed: Uint8Array }).seed
    const key = derivePrivateKey(seed, row.path) as Uint8Array
    expect(await createEthCrypto({ net: netOf(1) }).addressFromKey(secp256k1.getPublicKey(key, true), { path: row.path })).toBe(row.address)
  })
})
