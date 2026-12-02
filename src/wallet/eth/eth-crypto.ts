// The Ethereum Crypto: it holds no key. It turns a site's call into the payload an Account signs (a personal message,
// typed data, or a transaction with its nonce, gas and fees filled in), and the Account's signature back into what the
// site asked for. It never reads the facts of a request: those come from the decoder over the payload it hands back.
import { secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import type { AddressRequest, CryptoOperation, CryptoProvider, CryptoRefusal, CryptoRequires, FinishResult, PlainValue, PrepareResult, SigningSource } from '../crypto.js'
import type { SignRequest } from '../account.js'
import { addressOfPublicKey, parseAddress, toChecksumAddress } from '../sign-payloads/eth-address.js'
import { ethDigest, ethPayload, ETH_SCHEME, MAX_MESSAGE_BYTES } from '../sign-payloads/eth.js'
import type { EthPayloadType } from '../sign-payloads/eth.js'
import { parseUnsignedTransaction } from '../sign-payloads/eth-transaction.js'
import { integerValue, MAX_TYPED_DATA_BYTES, readTypedData } from '../sign-payloads/eth-typed-data.js'
import { gasLimitOfBlock, gasWithMargin } from './gas-margin.js'

/** One call to ETH_NET_0_1_READONLY: the function name and its arguments. The wallet binds it to the read profile. */
export type EthNetCall = (fn: string, args: readonly unknown[]) => Promise<unknown>

export interface EthCryptoDeps {
  readonly net: EthNetCall
}

export const ETH_CODE = 'ETH_0_1'
export const ETH_REQUIRES: CryptoRequires = { scheme: ETH_SCHEME, capabilities: ['sign'], keyList: ['m/44\'/60\'/{*}'] }

/** Most reads of the network one `prepare` makes: the chain, the nonce, the gas, the latest block (the gas limit it allows and its base fee), the tip the node suggests and the recent blocks' tips. */
export const MAX_NET_READS = 6
/** No transaction may ask for more gas than this: past it, no block takes it. */
export const MAX_GAS = 30_000_000
const MAX_DATA_BYTES = 65_536
const UINT256_MAX = (1n << 256n) - 1n
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/
const FIELDS = new Set(['from', 'to', 'gas', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'value', 'data', 'nonce', 'chainId'])

class Refusal extends Error {
  constructor (readonly reason: CryptoRefusal) { super(reason) }
}

const refuse = (reason: CryptoRefusal): never => { throw new Refusal(reason) }
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

function quantity (value: unknown): bigint | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !QUANTITY.test(value)) return refuse('bad-arguments')
  return BigInt(value)
}

function whole (value: unknown, max: number): number | undefined {
  if (value === undefined) return undefined
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : refuse('bad-arguments')
}

const hexOf = (value: bigint): string => `0x${value.toString(16)}`

/** A bounded count of reads of the network, so a call can never cost the person's node more than `MAX_NET_READS`. */
function limited (net: EthNetCall): EthNetCall {
  let reads = 0
  return async (fn, args) => {
    reads += 1
    if (reads > MAX_NET_READS) return refuse('failed')
    try {
      return await net(fn, args)
    } catch {
      return refuse('unavailable')
    }
  }
}

async function chainOf (net: EthNetCall): Promise<bigint> {
  const chain = await net('chainId', [])
  return typeof chain === 'number' && Number.isSafeInteger(chain) && chain > 0 ? BigInt(chain) : refuse('unavailable')
}

interface Fees {
  readonly kind: 'legacy' | 'eip1559'
  readonly gasPrice: bigint
  readonly tip: bigint
  readonly cap: bigint
}

/** The blocks whose rewards a tip is taken from, and the share of a block's gas that paid at least the reward asked of it: the median of the blocks' middle rewards is what an ordinary transaction paid lately. */
const TIP_BLOCKS = 10
const TIP_PERCENTILE = 50
/** Fewest blocks that must answer a reward for the answer to say anything: a node that gives fewer is read as giving none. */
const MIN_TIP_BLOCKS = 5

/** The middle of the values, or the mean of the two in the middle. Never called with none. */
function medianOf (values: readonly bigint[]): bigint {
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const middle = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[middle] as bigint : ((sorted[middle - 1] as bigint) + (sorted[middle] as bigint)) / 2n
}

/** What a transaction paid at the middle of each of the last blocks, as their median; undefined when the network does not give the rewards of enough blocks. */
async function recentTip (net: EthNetCall): Promise<bigint | undefined> {
  let history: unknown
  try {
    history = await net('feeHistory', [TIP_BLOCKS, 'latest', [TIP_PERCENTILE]])
  } catch (error) {
    // A network that has no fee history leaves the node's suggestion to stand; any other refusal, such as one past the cap on reads, is not for this read to hide.
    if (error instanceof Refusal && error.reason === 'unavailable') return undefined
    throw error
  }
  const rows = isRecord(history) && Array.isArray(history.reward) ? history.reward : []
  const rewards = rows.flatMap((row: unknown) => Array.isArray(row) && typeof row[0] === 'string' && QUANTITY.test(row[0]) ? [BigInt(row[0])] : [])
  return rewards.length >= MIN_TIP_BLOCKS ? medianOf(rewards) : undefined
}

/**
 * The fees of a transaction the page left them open. A tip the page names is kept, and so is a cap. When it names no tip the node's suggestion is a floor, since a node suggests the
 * lowest tip that gets a transaction into a block and a pool that is full takes no transaction that pays less than the ones it holds, so the tip is what an ordinary transaction paid
 * lately (`recentTip`) when that is more. The cap is twice the base fee and the tip.
 */
async function feesOf (net: EthNetCall, latestBlock: () => Promise<unknown>, given: { gasPrice: bigint | undefined, tip: bigint | undefined, cap: bigint | undefined }): Promise<Fees> {
  if (given.gasPrice !== undefined) return { kind: 'legacy', gasPrice: given.gasPrice, tip: 0n, cap: 0n }
  if (given.tip !== undefined && given.cap !== undefined) return { kind: 'eip1559', gasPrice: 0n, tip: given.tip, cap: given.cap }
  const block = await latestBlock()
  const base = isRecord(block) && typeof block.baseFeePerGas === 'string' && QUANTITY.test(block.baseFeePerGas) ? BigInt(block.baseFeePerGas) : null
  if (base === null && given.tip === undefined && given.cap === undefined) {
    const price = await net('gasPrice', [])
    return { kind: 'legacy', gasPrice: typeof price === 'string' && QUANTITY.test(price) ? BigInt(price) : refuse('unavailable'), tip: 0n, cap: 0n }
  }
  if (base === null) return refuse('unavailable')
  let tip = given.tip
  if (tip === undefined) {
    const suggested = await net('maxPriorityFeePerGas', [])
    const floor = typeof suggested === 'string' && QUANTITY.test(suggested) ? BigInt(suggested) : refuse('unavailable')
    const recent = await recentTip(net)
    const wanted = recent !== undefined && recent > floor ? recent : floor
    // A page that named the cap and not the tip has the tip held under it, down to the floor the node asks.
    tip = given.cap !== undefined && wanted > given.cap && floor <= given.cap ? given.cap : wanted
  }
  return { kind: 'eip1559', gasPrice: 0n, tip, cap: given.cap ?? 2n * base + tip }
}

async function buildTransaction (argument: unknown, from: SigningSource, net: EthNetCall): Promise<Uint8Array> {
  if (!isRecord(argument) || Object.keys(argument).some((key) => !FIELDS.has(key))) return refuse('bad-arguments')
  const sender = parseAddress(from.address)
  if (sender === null) return refuse('failed')
  if (argument.from !== undefined) {
    const named = parseAddress(argument.from)
    if (named === null || bytesToHex(named) !== bytesToHex(sender)) return refuse('bad-arguments')
  }
  const to = argument.to === undefined ? undefined : parseAddress(argument.to) ?? refuse('bad-arguments')
  const data = argument.data === undefined ? new Uint8Array() : argument.data instanceof Uint8Array && argument.data.length <= MAX_DATA_BYTES ? argument.data : refuse('bad-arguments')
  const value = quantity(argument.value) ?? 0n
  const gasPrice = quantity(argument.gasPrice)
  const tip = quantity(argument.maxPriorityFeePerGas)
  const cap = quantity(argument.maxFeePerGas)
  if ((gasPrice !== undefined && (tip !== undefined || cap !== undefined)) || [value, gasPrice, tip, cap].some((amount) => amount !== undefined && amount > UINT256_MAX)) return refuse('bad-arguments')
  const nonceGiven = whole(argument.nonce, Number.MAX_SAFE_INTEGER)
  const gasGiven = whole(argument.gas, MAX_GAS)
  const claimed = whole(argument.chainId, Number.MAX_SAFE_INTEGER)

  const chainId = await chainOf(net)
  if (claimed !== undefined && BigInt(claimed) !== chainId) return refuse('bad-arguments')
  const nonce = nonceGiven ?? (await (async () => {
    const count = await net('getTransactionCount', [from.address, 'latest'])
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : refuse('unavailable')
  })())
  // The latest block is read once, for the gas limit it allows and for the base fee, and only when one of them is open.
  let latest: Promise<unknown> | undefined
  const latestBlock = async (): Promise<unknown> => await (latest ??= net('getBlock', ['latest']))
  const gas = gasGiven ?? (await (async () => {
    const estimate = await net('estimateGas', [{ from: from.address, ...(to === undefined ? {} : { to: toChecksumAddress(to) }), ...(value === 0n ? {} : { value: hexOf(value) }), ...(data.length === 0 ? {} : { data }) }])
    if (typeof estimate !== 'number' || !Number.isSafeInteger(estimate) || estimate <= 0 || estimate > MAX_GAS) return refuse('unavailable')
    // An estimate is a bare figure: a call that hands gas on needs more than it uses (see `gas-margin.ts`). A network that gives no block leaves the margin to the cap on one transaction.
    return gasWithMargin(estimate, gasLimitOfBlock(await latestBlock().catch(() => undefined)))
  })())
  if (gas === 0) return refuse('bad-arguments')
  const fees = await feesOf(net, latestBlock, { gasPrice, tip, cap })
  if (fees.kind === 'eip1559' && fees.cap < fees.tip) return refuse('bad-arguments')

  const common = { chainId: Number(chainId), nonce, gas: BigInt(gas), value, data: bytesToHex(data) === '' ? undefined : `0x${bytesToHex(data)}` as const, to: to === undefined ? undefined : toChecksumAddress(to) as `0x${string}` }
  const transaction: TransactionSerializable = fees.kind === 'legacy'
    ? { type: 'legacy', ...common, gasPrice: fees.gasPrice }
    : { type: 'eip1559', ...common, maxPriorityFeePerGas: fees.tip, maxFeePerGas: fees.cap }
  return hexToBytes(serializeTransaction(transaction).slice(2))
}

const refused = (reason: CryptoRefusal): { ok: false, reason: CryptoRefusal } => ({ ok: false, reason })

function signRequest (type: EthPayloadType, payload: Uint8Array, from: SigningSource): SignRequest {
  return { scheme: from.scheme, path: from.path, payloadType: type, payload, context: {} }
}

const PAYLOAD_OF: Readonly<Record<string, EthPayloadType>> = {
  signMessage: 'eth-personal-message',
  signTypedData: 'eth-typed-data',
  signTransaction: 'eth-transaction'
}

async function prepareOperation (operation: CryptoOperation, from: SigningSource, net: EthNetCall): Promise<PrepareResult> {
  const type = Object.hasOwn(PAYLOAD_OF, operation.name) ? PAYLOAD_OF[operation.name] : undefined
  if (type === undefined) return refused('unsupported-operation')
  const [argument] = operation.args
  let body: Uint8Array
  if (type === 'eth-personal-message') {
    body = argument instanceof Uint8Array && argument.length <= MAX_MESSAGE_BYTES && operation.args.length === 1 ? argument : refuse('bad-arguments')
  } else if (type === 'eth-typed-data') {
    body = typeof argument === 'string' && operation.args.length === 1 ? new TextEncoder().encode(argument) : refuse('bad-arguments')
    const read = body.length <= MAX_TYPED_DATA_BYTES ? readTypedData(body) : null
    if (read === null) return refused('bad-arguments')
    const named = read.data.domain.chainId
    if (named !== undefined && integerValue('uint256', named) !== await chainOf(net)) return refused('bad-arguments')
  } else {
    body = operation.args.length === 1 ? await buildTransaction(argument, from, net) : refuse('bad-arguments')
  }
  const payload = ethPayload(type, body)
  if (ethDigest(type, payload) === null) return refused('bad-arguments')
  return { ok: true, request: signRequest(type, payload, from), carry: { payload, address: from.address } }
}

function recoveryOf (signature: Uint8Array, digest: Uint8Array, address: Uint8Array): { r: Uint8Array, s: Uint8Array, recovery: 0 | 1 } | null {
  if (!(signature instanceof Uint8Array) || (signature.length !== 64 && signature.length !== 65)) return null
  const compact = signature.subarray(0, 64)
  const given = signature[64]
  const candidates: Array<0 | 1> = given === undefined ? [0, 1] : given === 0 || given === 27 ? [0] : given === 1 || given === 28 ? [1] : []
  for (const recovery of candidates) {
    try {
      const parsed = secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery)
      if (parsed.hasHighS()) return null
      const found = addressOfPublicKey(parsed.recoverPublicKey(digest).toRawBytes(false))
      if (found !== null && bytesToHex(found) === bytesToHex(address)) return { r: compact.subarray(0, 32), s: compact.subarray(32), recovery }
    } catch {
      continue
    }
  }
  return null
}

/** The parts of `signature` when it is the signature of `address` over the digest of a payload of `type`, which is the one check of an Account's answer to an Ethereum request. */
function answerOf (type: string, payload: Uint8Array, address: string, signature: Uint8Array): { r: Uint8Array, s: Uint8Array, recovery: 0 | 1 } | null {
  const signer = parseAddress(address)
  const digest = ethDigest(type, payload)
  return signer === null || digest === null ? null : recoveryOf(signature, digest, signer)
}

/**
 * Whether an Account's answer to an Ethereum request is the signature of the request's payload by the address the request was prepared for: 64 or 65 bytes, low-S, and the signer it
 * recovers is that address. The wallet asks it of every answer, whoever prepared the request, so an installed Crypto never sees an answer another key gave; this Crypto's `finish` asks the same.
 */
export function ethAnswerHolds (request: Pick<SignRequest, 'payloadType' | 'payload'>, address: string, signature: Uint8Array): boolean {
  return answerOf(request.payloadType, request.payload, address, signature) !== null
}

async function finishOperation (operation: CryptoOperation, carry: PlainValue | undefined, signature: Uint8Array): Promise<FinishResult> {
  const type = Object.hasOwn(PAYLOAD_OF, operation.name) ? PAYLOAD_OF[operation.name] : undefined
  if (type === undefined) return refused('unsupported-operation')
  if (!isRecord(carry) || !(carry.payload instanceof Uint8Array) || typeof carry.address !== 'string') return refused('failed')
  const found = answerOf(type, carry.payload, carry.address, signature)
  if (found === null) return refused('failed')
  if (type !== 'eth-transaction') {
    const out = new Uint8Array(65)
    out.set(found.r, 0)
    out.set(found.s, 32)
    out[64] = 27 + found.recovery
    return { ok: true, result: out }
  }
  const read = parseUnsignedTransaction(carry.payload.subarray(1))
  if (read === null) return refused('failed')
  const common = { chainId: Number(read.chainId), nonce: Number(read.nonce), gas: read.gasLimit, value: read.value, data: read.data.length === 0 ? undefined : `0x${bytesToHex(read.data)}` as const, to: read.to === null ? undefined : toChecksumAddress(read.to) as `0x${string}` }
  const parts = { r: `0x${bytesToHex(found.r)}` as const, s: `0x${bytesToHex(found.s)}` as const, v: BigInt(27 + found.recovery), yParity: found.recovery }
  const transaction: TransactionSerializable = read.type === 0
    ? { type: 'legacy', ...common, gasPrice: read.maxFeePerGas }
    : { type: 'eip1559', ...common, maxPriorityFeePerGas: read.maxPriorityFeePerGas, maxFeePerGas: read.maxFeePerGas }
  return { ok: true, result: hexToBytes(serializeTransaction(transaction, parts).slice(2)) }
}

/** The Crypto of ETH_0_1. `net` is how it reads the chain, nonce, gas and fees; the wallet gives it the read-only profile of ETH_NET_0_1. */
export function createEthCrypto (deps: EthCryptoDeps): CryptoProvider {
  return {
    code: ETH_CODE,
    requires: ETH_REQUIRES,
    addressFromKey: async (publicKey: Uint8Array, _request: AddressRequest) => {
      const address = addressOfPublicKey(publicKey)
      return address === null ? null : toChecksumAddress(address)
    },
    prepare: async (operation, from) => {
      try {
        return await prepareOperation(operation, from, limited(deps.net))
      } catch (error) {
        if (error instanceof Refusal) return refused(error.reason)
        return refused('failed')
      }
    },
    finish: async (operation, carry, signature) => {
      try {
        return await finishOperation(operation, carry, signature)
      } catch {
        return refused('failed')
      }
    }
  }
}
