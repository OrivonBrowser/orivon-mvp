// The money of the person's Cryptos over the fake nodes of a rig: the wallet package's own functions, asked the way the browser asks them, so that what a test says of a chain is read by the code
// that reads the real one. A node answers here from the ports a rig fakes, and says of a receipt it does not have what the light client says.
import { decodeFunctionData, encodeFunctionResult, pad, parseAbi, toBytes, toHex } from 'viem'
import type { Hex } from 'viem'
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { MULTICALL3, SEPOLIA_CHAIN_ID } from '../../../../trust/payment-pins.js'
import { createBtcMoney } from '../../../../packages/wallet/btc/money/index.js'
import { createChainPicker } from '../../../../packages/wallet/eth/chains.js'
import { createEthMoney } from '../../../../packages/wallet/eth/money/index.js'
import { createChainReader } from '../../../../packages/wallet/eth/net.js'
import { BITCOIN_CODE } from '../../../../payments/assets.js'
import { NO_RECEIPT_WORDS } from '../../../../packages/helios/integration/light-client/tests/recorded/transaction-answers.js'
import type { AnsweredRead } from '../../../../standards/call-context.js'
import { CRYPTO_REQUIRES } from '../../../wallet/builtins.js'
import { createCryptoMoney } from '../../../wallet/crypto-money.js'
import type { CryptoMoney } from '../../../wallet/crypto-money.js'
import type { MoneyFor } from '../crypto-port.js'
import type { BtcNode, EthNode } from './rig-nodes.js'

interface Nodes { readonly eth: EthNode, readonly btc: BtcNode }
interface Said { readonly value: unknown, readonly proven: boolean }

const signal = new AbortController().signal
const hex = (value: bigint): string => `0x${value.toString(16)}`
const plain = async (value: Promise<unknown>): Promise<Said> => ({ value: await value, proven: true })
const MULTICALL = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])'])

/** The answer to the balance of a token a Crypto asks for, of one address, or of several in one call of Multicall3. */
async function balancesOf (eth: EthNode, { to, data }: { readonly to: string, readonly data: Uint8Array }): Promise<Uint8Array> {
  const one = async (token: string, call: string): Promise<Hex> => pad(toHex(await eth.tokenBalance(token, `0x${call.slice(-40)}`, signal)))
  if (to !== MULTICALL3) return toBytes(await one(to, toHex(data)))
  const { args: [calls] } = decodeFunctionData({ abi: MULTICALL, data: toHex(data) })
  const result = await Promise.all(calls.map(async (call) => ({ success: true, returnData: await one(call.target, call.callData) })))
  return toBytes(encodeFunctionResult({ abi: MULTICALL, functionName: 'aggregate3', result }))
}

/** What the Ethereum node of the rig answers: its fee is taken apart into the price and the tip the Crypto makes the same fee of. */
async function ethereum (eth: EthNode, code: string, fn: string, args: readonly unknown[]): Promise<Said> {
  const [first] = args
  // The nodes of a test network are on it, whatever chain the person's Ethereum nodes are on.
  const chain = async (): Promise<number> => code.startsWith('SEPOLIA_') ? SEPOLIA_CHAIN_ID : await eth.chainId(signal)
  // The Crypto's cap is twice the price less the tip: the tip takes the odd wei, so the cap it makes is exactly the node's.
  const fees = async () => {
    const read = await eth.fees(signal)
    if (read === null) throw new Error('no fee')
    const tip = read.maxPriorityFeePerGas + ((read.maxFeePerGas - read.maxPriorityFeePerGas) & 1n)
    return { price: (read.maxFeePerGas + tip) / 2n, tip }
  }
  switch (fn) {
    case 'chainId': return await plain(chain())
    case 'gasPrice': return await plain(fees().then((read) => hex(read.price)))
    case 'maxPriorityFeePerGas': return await plain(fees().then((read) => hex(read.tip)))
    case 'getBalance': return await plain(eth.balance(first as string, signal).then(hex))
    case 'call': return await plain(balancesOf(eth, first as { readonly to: string, readonly data: Uint8Array }).then((data) => ({ data })))
    case 'getTransactionCount': return await plain(eth.transactionCount(first as string, signal))
    case 'getCode': return await plain(eth.code(first as string, signal))
    case 'estimateGas': {
      const { value, ...call } = first as { readonly from: string, readonly to: string, readonly data?: Uint8Array, readonly value?: string }
      return await plain(eth.estimateGas({ ...call, ...(value === undefined ? {} : { value: BigInt(value) }) }, signal))
    }
    case 'blockNumber': return await plain(Promise.resolve((eth as { readonly head?: number }).head ?? 1))
    case 'getTransactionReceipt': {
      const found = await eth.receipt(first as string, await chain(), signal)
      if (found === null && eth.answersNoReceipt === true) return { value: null, proven: false }
      if (found === null) throw new Error(NO_RECEIPT_WORDS)
      return { value: found.receipt, proven: found.verified }
    }
    // As a real node: nothing it could check says that a transaction does not exist.
    case 'getTransaction': return await eth.isKnown(first as string, signal).then((known) => known ? { value: {}, proven: true } : { value: null, proven: false })
    default: throw new Error(`the rig's Ethereum node does not answer ${fn}`)
  }
}

async function bitcoin (btc: BtcNode, fn: string, args: readonly unknown[]): Promise<Said> {
  const [first, second] = args
  switch (fn) {
    case 'estimateFees': return await plain(btc.feeRate(signal).then((fast) => ({ fast })))
    case 'getOutspend': return await plain(btc.outspend(first as string, second as number, signal))
    case 'getUTXOs': return await plain(btc.coins(first as string, signal).then((coins) => coins.filter((coin) => coin.address === first).map(({ txid, index, sats }) => ({ txid, index, sats, height: 1 }))))
    case 'getTransaction': {
      const confirmations = await btc.confirmations(first as string, signal)
      const raw = await btc.raw(first as string, signal)
      return await plain(Promise.resolve(confirmations === null && raw === null ? null : { raw: raw ?? new Uint8Array(1), confirmations: confirmations ?? 0, height: confirmations === null || confirmations === 0 ? null : 1 }))
    }
    default: throw new Error(`the rig's Bitcoin node does not answer ${fn}`)
  }
}

/** The node codes as a Crypto is handed them: with `proof: 'only'` an answer nobody checked is no answer, with `'with'` it says that nobody did. */
function contextOf (nodes: Nodes, told: ((read: AnsweredRead) => void) | undefined): IntegrationCallContext {
  const use = async (code: string, options?: { readonly proof?: 'with' | 'only' }): Promise<unknown> => new Proxy({}, {
    get: (_target, fn) => typeof fn !== 'string' || fn === 'then'
      ? undefined
      : async (...args: unknown[]) => {
        const { value, proven } = await (code.startsWith('BTC_') ? bitcoin(nodes.btc, fn, args) : ethereum(nodes.eth, code, fn, args))
        const proof = options?.proof
        if (proof === 'only' && !proven) throw new Error('no node proved the answer')
        told?.({ code, provider: 'the rig\'s node', depth: 2, proof: proof !== undefined, proven: proof !== undefined && proven })
        return proof === undefined ? value : { value, proven }
      }
  })
  return { use } as unknown as IntegrationCallContext
}

/** The active Crypto of each coin over the nodes of a rig. `calls` is told each function it is asked and for whom. */
export function rigMoney (nodesFor: (payer: string) => Nodes, calls: (code: string, fn: string, payer: string) => void = () => {}): MoneyFor {
  return (code, payer): CryptoMoney | undefined => {
    const requires = CRYPTO_REQUIRES[code]
    if (requires === undefined) return undefined
    const rules: IntegrationImplementation = code === BITCOIN_CODE ? createBtcMoney() : createEthMoney(createChainPicker(createChainReader()))
    return createCryptoMoney({
      code, by: { id: `rig#${code}`, name: 'The rig\'s Crypto' }, requires,
      call: async (fn, args, told) => { calls(code, fn, payer); return await (rules[fn] as (...given: unknown[]) => Promise<unknown>)(contextOf(nodesFor(payer), told), ...args) },
      strike: (reason) => { throw new Error(`the Crypto was struck: ${reason}`) }
    })
  }
}
