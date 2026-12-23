// A JSON-RPC endpoint with a fixed chain, for the suites that read Ethereum through the verifier host: what a light client
// would prove is here only what a table says, a receipt it does not have is refused in the light client's recorded words, and a signed transaction is answered by its raw bytes. `ethRpcHandler` is the endpoint without a socket; `startEthRpcFixture` serves it
// on loopback together with a gateway for the one offchain lookup it knows, which `ORIVON_TEST_ETH_RPC` points a test build at.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { encodeErrorResult, decodeAbiParameters, keccak256, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { NO_RECEIPT_WORDS, NO_TRANSACTION } from '../../src/packages/helios/integration/light-client/tests/recorded/transaction-answers.js'

export const CHAIN_ID = '0x1'
export const HEAD = '0x100'
export const ACCOUNT = '0x00000000000000000000000000000000000000a1'
export const CONTRACT = '0x00000000000000000000000000000000000000c1'
export const BALANCE = '0xde0b6b3a7640000'
export const NONCE = '0x5'
export const CODE = '0x6001'
export const SLOT_ZERO = `0x${'00'.repeat(31)}2a`
const ZERO_HASH = `0x${'00'.repeat(32)}`
export const BLOCK_HASH = `0x${'ab'.repeat(32)}`

/** `call` with this data answers `ANSWER`. */
export const PLAIN_CALL = '0x11111111'
export const ANSWER = `0x${'00'.repeat(31)}07`
/** `call` with this data reverts with an OffchainLookup whose gateway answers `GATEWAY_ANSWER`, and whose callback returns it. */
export const LOOKUP_CALL = '0x22222222'
export const GATEWAY_ANSWER = '0xc0ffee'
/** `call` with this data reverts with an OffchainLookup whose callback reverts with another, for ever. */
export const ENDLESS_CALL = '0x33333333'
/** `call` with this data reverts with `REVERT_DATA`, an Error(string). */
export const REVERTING_CALL = '0x44444444'

/** `eth_sendRawTransaction` with this raw transaction is refused the way a node refuses one it cannot pay for. */
export const SEND_REFUSED = '0x02ee01'
/** ... with this one answers that the node already has it. */
export const SEND_KNOWN = '0x02ee02'
/** ... with this one answers that its nonce is too low, and the receipt of its hash exists: it was mined. */
export const SEND_MINED = '0x02ee03'
/** ... with this one answers that its nonce is too low and no receipt exists: another transaction took the nonce. */
export const SEND_OUTRUN = '0x02ee04'
/** The hash a node answers for a raw transaction it took. */
export const hashOfRaw = (raw: string): string => keccak256(raw as Hex)

const CALLBACK = '0xabcdef01'
const AGAIN = '0xabcdef02'
const lookupError = parseAbi(['error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'])
const revertError = parseAbi(['error Error(string message)'])
export const REVERT_DATA = encodeErrorResult({ abi: revertError, errorName: 'Error', args: ['nope'] })

/** The two Chainlink USD proxies on mainnet, lower case as a node receives them, and the selector of `latestRoundData()`. */
export const ETH_USD_PROXY = '0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419'
export const BTC_USD_PROXY = '0xf4030086522a5beea4988f8ca5b36dbc97bee88c'
export const LATEST_ROUND_DATA = '0xfeaf968c'

/** What the fixture's two feeds answer: the price in eight decimals, and how long ago the round was updated (seconds). */
export interface FixtureFeeds { ethAnswer: bigint, btcAnswer: bigint, ageSeconds: number }
export const freshFeeds = (): FixtureFeeds => ({ ethAnswer: 222_591_664_788n, btcAnswer: 7_706_193_000_000n, ageSeconds: 30 })

const word = (value: bigint): string => (value < 0n ? (1n << 256n) + value : value).toString(16).padStart(64, '0')

/** `latestRoundData()` of a feed whose round was completed `ageSeconds` ago, in the five words a proxy answers. */
function feedRound (answer: bigint, ageSeconds: number): Hex {
  const updatedAt = BigInt(Math.floor(Date.now() / 1000) - ageSeconds)
  const roundId = 129_127_208_515_966_896_489n
  return `0x${[roundId, answer, updatedAt - 20n, updatedAt, roundId].map(word).join('')}`
}

export interface RpcCall { readonly method: string, readonly params: readonly unknown[] }
export type Reply = { readonly result: unknown } | { readonly error: { readonly code: number, readonly message: string, readonly data?: string } }

function revert (data: Hex): Reply {
  return { error: { code: 3, message: 'execution reverted', data } }
}

function lookup (gateway: string, callbackFunction: Hex): Reply {
  const data = encodeErrorResult({ abi: lookupError, errorName: 'OffchainLookup', args: [CONTRACT, [`${gateway}/{sender}/{data}.json`], '0x1234', callbackFunction, '0xbeef'] })
  return revert(data)
}

/** The fixture chain's answer to one call; `gateway` is the origin its lookups name. */
function answerCall (tx: { to?: string, data?: string }, gateway: string, feeds: FixtureFeeds): Reply {
  const data = tx.data ?? '0x'
  if (data === LATEST_ROUND_DATA) {
    const to = tx.to?.toLowerCase()
    if (to === ETH_USD_PROXY) return { result: feedRound(feeds.ethAnswer, feeds.ageSeconds) }
    if (to === BTC_USD_PROXY) return { result: feedRound(feeds.btcAnswer, feeds.ageSeconds) }
  }
  if (data === PLAIN_CALL) return { result: ANSWER }
  if (data === LOOKUP_CALL) return lookup(gateway, CALLBACK)
  if (data === ENDLESS_CALL || data.startsWith(AGAIN)) return lookup(gateway, AGAIN)
  if (data === REVERTING_CALL) return revert(REVERT_DATA)
  if (data.startsWith(CALLBACK)) {
    const [response] = decodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], `0x${data.slice(CALLBACK.length)}`)
    return { result: response }
  }
  return { result: '0x' }
}

function answerSend (raw: string): Reply {
  if (raw === SEND_REFUSED) return { error: { code: -32000, message: 'insufficient funds for gas * price + value' } }
  if (raw === SEND_KNOWN) return { error: { code: -32000, message: 'already known' } }
  if (raw === SEND_MINED || raw === SEND_OUTRUN) return { error: { code: -32000, message: 'nonce too low: next nonce 8, tx nonce 7' } }
  return { result: hashOfRaw(raw) }
}

/** The endpoint without a socket: one JSON-RPC request in, its reply out. */
export function ethRpcHandler (call: RpcCall, gateway = 'https://gateway.example', feeds: FixtureFeeds = freshFeeds()): Reply {
  const { method, params } = call
  switch (method) {
    case 'eth_chainId': return { result: CHAIN_ID }
    case 'eth_blockNumber': return { result: HEAD }
    case 'eth_getBlockByNumber': return { result: { number: params[0] === 'earliest' ? '0x0' : HEAD, hash: BLOCK_HASH, parentHash: ZERO_HASH, gasLimit: '0x1c9c380', gasUsed: '0x5208', miner: ACCOUNT, timestamp: '0x65000000', transactions: [] } }
    case 'eth_getBlockByHash': return { result: { number: HEAD, hash: params[0], parentHash: ZERO_HASH, gasLimit: '0x1c9c380', gasUsed: '0x5208', miner: ACCOUNT, timestamp: '0x65000000', transactions: [] } }
    case 'eth_getBalance': return { result: BALANCE }
    case 'eth_getTransactionCount': return { result: NONCE }
    case 'eth_getCode': return { result: CODE }
    case 'eth_getStorageAt': return { result: SLOT_ZERO }
    case 'eth_call': return answerCall(params[0] as { to?: string, data?: string }, gateway, feeds)
    case 'eth_estimateGas': return { result: '0x5208' }
    case 'eth_gasPrice': return { result: '0x3b9aca00' }
    case 'eth_maxPriorityFeePerGas': return { result: '0x59682f00' }
    case 'eth_feeHistory': return { result: { oldestBlock: '0xff', baseFeePerGas: ['0x1', '0x1'], gasUsedRatio: [0.5] } }
    case 'eth_getTransactionByHash': return { result: NO_TRANSACTION }
    case 'eth_getTransactionReceipt':
      if (params[0] === hashOfRaw(SEND_MINED)) return { result: { transactionHash: params[0], blockHash: BLOCK_HASH, blockNumber: HEAD, status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] } }
      // Asked by a send that was told its nonce is too low, which asks the server itself: a server answers null where the light client fails.
      return params[0] === hashOfRaw(SEND_OUTRUN) ? { result: null } : { error: { code: -32000, message: NO_RECEIPT_WORDS } }
    case 'eth_sendRawTransaction': return answerSend(String(params[0]))
    case 'eth_getLogs': return { result: [] }
    case 'eth_getProof': return { result: { address: params[0], balance: BALANCE, nonce: NONCE, codeHash: ZERO_HASH, storageHash: ZERO_HASH, accountProof: [], storageProof: [] } }
    default: return { error: { code: -32601, message: `${method} does not exist` } }
  }
}

export interface RunningEthRpcFixture {
  /** The endpoint `ORIVON_TEST_ETH_RPC` names. */
  readonly url: string
  /** Every JSON-RPC call received, in order. */
  readonly calls: RpcCall[]
  /** The raw transaction of every `eth_sendRawTransaction` received, in order: its length is how many times a send reached the endpoint. */
  readonly sends: string[]
  /** Every path the gateway was asked for. */
  readonly gatewayRequests: string[]
  /** What the two Chainlink feeds answer; a spec changes it to make a price old or different. */
  readonly feeds: FixtureFeeds
  close: () => Promise<void>
}

export interface EthRpcFixtureOptions {
  /** Answers a call before the fixed chain does; undefined leaves the call to the fixed chain. */
  readonly handle?: (call: RpcCall) => Reply | undefined
}

export async function startEthRpcFixture (options: EthRpcFixtureOptions = {}): Promise<RunningEthRpcFixture> {
  const calls: RpcCall[] = []
  const sends: string[] = []
  const gatewayRequests: string[] = []
  const feeds = freshFeeds()
  let origin = ''
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      response.setHeader('content-type', 'application/json')
      if (request.method === 'GET' && request.url?.startsWith('/gateway/') === true) {
        gatewayRequests.push(request.url)
        response.end(JSON.stringify({ data: GATEWAY_ANSWER }))
        return
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id: unknown, method: string, params?: unknown[] }
      const call = { method: body.method, params: body.params ?? [] }
      calls.push(call)
      if (call.method === 'eth_sendRawTransaction') sends.push(String(call.params[0]))
      response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...(options.handle?.(call) ?? ethRpcHandler(call, `${origin}/gateway`, feeds)) }))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  return {
    url: origin,
    calls,
    sends,
    gatewayRequests,
    feeds,
    close: async () => await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  }
}
