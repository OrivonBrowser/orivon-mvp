// A JSON-RPC endpoint with a fixed chain, for the suites that read Ethereum through the verifier host: what a light client
// would prove is here only what a table says. `ethRpcHandler` is the endpoint without a socket; `startEthRpcFixture` serves it
// on loopback together with a gateway for the one offchain lookup it knows, which `ORIVON_TEST_ETH_RPC` points a test build at.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { encodeAbiParameters, encodeErrorResult, decodeAbiParameters, parseAbi } from 'viem'
import type { Hex } from 'viem'

export const CHAIN_ID = '0x1'
export const HEAD = '0x100'
export const ACCOUNT = '0x00000000000000000000000000000000000000a1'
export const CONTRACT = '0x00000000000000000000000000000000000000c1'
export const BALANCE = '0xde0b6b3a7640000'
export const NONCE = '0x5'
export const CODE = '0x6001'
export const SLOT_ZERO = `0x${'00'.repeat(31)}2a`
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

const CALLBACK = '0xabcdef01'
const AGAIN = '0xabcdef02'
const lookupError = parseAbi(['error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'])
const revertError = parseAbi(['error Error(string message)'])
export const REVERT_DATA = encodeErrorResult({ abi: revertError, errorName: 'Error', args: ['nope'] })

export interface RpcCall { readonly method: string, readonly params: readonly unknown[] }
type Reply = { readonly result: unknown } | { readonly error: { readonly code: number, readonly message: string, readonly data?: string } }

function revert (data: Hex): Reply {
  return { error: { code: 3, message: 'execution reverted', data } }
}

function lookup (gateway: string, callbackFunction: Hex): Reply {
  const data = encodeErrorResult({ abi: lookupError, errorName: 'OffchainLookup', args: [CONTRACT, [`${gateway}/{sender}/{data}.json`], '0x1234', callbackFunction, '0xbeef'] })
  return revert(data)
}

/** The fixture chain's answer to one call; `gateway` is the origin its lookups name. */
function answerCall (tx: { to?: string, data?: string }, gateway: string): Reply {
  const data = tx.data ?? '0x'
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

/** The endpoint without a socket: one JSON-RPC request in, its reply out. */
export function ethRpcHandler (call: RpcCall, gateway = 'https://gateway.example'): Reply {
  const { method, params } = call
  switch (method) {
    case 'eth_chainId': return { result: CHAIN_ID }
    case 'eth_blockNumber': return { result: HEAD }
    case 'eth_getBlockByNumber': return { result: { number: params[0] === 'earliest' ? '0x0' : HEAD, hash: BLOCK_HASH, timestamp: '0x65000000', transactions: [] } }
    case 'eth_getBlockByHash': return { result: { number: HEAD, hash: params[0], timestamp: '0x65000000', transactions: [] } }
    case 'eth_getBalance': return { result: BALANCE }
    case 'eth_getTransactionCount': return { result: NONCE }
    case 'eth_getCode': return { result: CODE }
    case 'eth_getStorageAt': return { result: SLOT_ZERO }
    case 'eth_call': return answerCall(params[0] as { to?: string, data?: string }, gateway)
    case 'eth_estimateGas': return { result: '0x5208' }
    case 'eth_gasPrice': return { result: '0x3b9aca00' }
    case 'eth_maxPriorityFeePerGas': return { result: '0x59682f00' }
    case 'eth_feeHistory': return { result: { oldestBlock: '0xff', baseFeePerGas: ['0x1', '0x1'], gasUsedRatio: [0.5] } }
    case 'eth_getTransactionByHash': return { result: null }
    case 'eth_getTransactionReceipt': return { result: null }
    case 'eth_getLogs': return { result: [] }
    case 'eth_getProof': return { result: { address: params[0], balance: BALANCE, accountProof: [], storageProof: [] } }
    default: return { error: { code: -32601, message: `${method} does not exist` } }
  }
}

export interface RunningEthRpcFixture {
  /** The endpoint `ORIVON_TEST_ETH_RPC` names. */
  readonly url: string
  /** Every JSON-RPC call received, in order. */
  readonly calls: RpcCall[]
  /** Every path the gateway was asked for. */
  readonly gatewayRequests: string[]
  close: () => Promise<void>
}

export async function startEthRpcFixture (): Promise<RunningEthRpcFixture> {
  const calls: RpcCall[] = []
  const gatewayRequests: string[] = []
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
      response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...ethRpcHandler(call, `${origin}/gateway`) }))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  return {
    url: origin,
    calls,
    gatewayRequests,
    close: async () => await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  }
}

/** The data a callback call carries for a gateway's `response`: what the fixture's contract would receive. */
export function callbackData (response: Hex): Hex {
  return `${CALLBACK}${encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], [response, '0xbeef']).slice(2)}` as Hex
}
