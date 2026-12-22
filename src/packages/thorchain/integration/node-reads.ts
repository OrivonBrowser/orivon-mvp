// The reads the swap makes through the codes it uses, asked for one call: THORNode's quote, vaults and deposit status, and the two
// chains. Every answer is read into the shapes the checks take; one that is not of that shape is a node that could not answer. A
// payout and the code at an address are asked with proof, so a node that did not check its answer is passed over.
import { bytesToHex } from '@noble/hashes/utils.js'
import { Transaction } from '@scure/btc-signer'
import type { IntegrationCallContext, OrivonIntegrationHost } from '../../../contracts/index.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { BTC_READ_CODE, ETH_READ_CODE, THORNODE_CODE } from './declaration.js'
import type { DepositStatus, OutTx, SwapQuote, SwapQuoteRequest } from './thornode.js'
import type { AgreedVault } from './thornode-quorum.js'

export interface ChainLog {
  readonly address: string
  readonly topics: readonly string[]
  readonly data: Uint8Array
  readonly removed?: boolean
}

export interface ChainReceipt {
  readonly transactionHash: string
  readonly status: number | null
  readonly logs: readonly ChainLog[]
}

export interface ChainTransaction {
  /** Computed from the bytes the node returned, never the id that was asked for. */
  readonly txid: string
  readonly confirmations: number
  readonly outputs: readonly { readonly script: Uint8Array, readonly amount: bigint }[]
  /** The coins it spends, as `txid` and position. */
  readonly inputs: readonly { readonly txid: string, readonly index: number }[]
}

export interface SwapReads {
  readonly quote: (request: SwapQuoteRequest) => Promise<SwapQuote>
  readonly vaults: () => Promise<readonly AgreedVault[]>
  readonly depositStatus: (hash: string) => Promise<DepositStatus | null>
  readonly chainId: () => Promise<number>
  /** The code at an address, proved. */
  readonly code: (address: string) => Promise<Uint8Array>
  /** A transaction's receipt, proved; null while no block has it. */
  readonly receipt: (txid: string) => Promise<ChainReceipt | null>
  /** The sender of a transaction, proved; null while no node has it. */
  readonly sender: (txid: string) => Promise<string | null>
  readonly bitcoinTransaction: (txid: string) => Promise<ChainTransaction | null>
}

type Call = (...args: unknown[]) => Promise<unknown>

const unavailable = (): Error => Object.assign(new Error('a node gave no answer that can be read'), { code: 'unavailable' })
const object = (value: unknown): Record<string, unknown> => { if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unavailable(); return value as Record<string, unknown> }
const list = (value: unknown): unknown[] => { if (!Array.isArray(value)) throw unavailable(); return value }
const text = (value: unknown): string => { if (typeof value !== 'string') throw unavailable(); return value }
const optionalText = (value: unknown): string | null => value === null ? null : text(value)
const units = (value: unknown): bigint => { const read = text(value); if (!/^\d{1,40}$/.test(read)) throw unavailable(); return BigInt(read) }
const optionalUnits = (value: unknown): bigint | null => value === null ? null : units(value)
const count = (value: unknown): number => { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw unavailable(); return value }
const flag = (value: unknown): boolean => { if (typeof value !== 'boolean') throw unavailable(); return value }
const bytes = (value: unknown): Uint8Array => { if (!(value instanceof Uint8Array)) throw unavailable(); return value }

function quoteOf (value: unknown): SwapQuote {
  const quote = object(value)
  const fees = object(quote['fees'])
  return {
    expectedAmountOut: units(quote['expectedAmountOut']),
    fees: { asset: text(fees['asset']), affiliate: units(fees['affiliate']), outbound: units(fees['outbound']), liquidity: units(fees['liquidity']), total: units(fees['total']), slippageBps: count(fees['slippageBps']), totalBps: count(fees['totalBps']) },
    expiresAt: count(quote['expiresAt']),
    inboundAddress: optionalText(quote['inboundAddress']),
    router: optionalText(quote['router']),
    memo: optionalText(quote['memo']),
    dustThreshold: optionalUnits(quote['dustThreshold']),
    recommendedMinAmountIn: optionalUnits(quote['recommendedMinAmountIn']),
    recommendedGasRate: optionalUnits(quote['recommendedGasRate']),
    gasRateUnits: optionalText(quote['gasRateUnits']),
    inboundConfirmationSeconds: count(quote['inboundConfirmationSeconds']),
    outboundDelaySeconds: count(quote['outboundDelaySeconds']),
    totalSwapSeconds: count(quote['totalSwapSeconds'])
  }
}

function vaultOf (value: unknown): AgreedVault {
  const vault = object(value)
  return {
    chain: text(vault['chain']),
    address: optionalText(vault['address']),
    router: optionalText(vault['router']),
    halted: flag(vault['halted']),
    globalTradingPaused: flag(vault['globalTradingPaused']),
    chainTradingPaused: flag(vault['chainTradingPaused']),
    chainLpActionsPaused: flag(vault['chainLpActionsPaused']),
    gasRate: optionalUnits(vault['gasRate']),
    gasRateUnits: optionalText(vault['gasRateUnits']),
    outboundFee: optionalUnits(vault['outboundFee']),
    dustThreshold: optionalUnits(vault['dustThreshold']),
    agreedBy: list(vault['agreedBy']).map(text)
  }
}

function outOf (value: unknown): OutTx {
  const out = object(value)
  const kind = out['kind']
  if (kind !== 'out' && kind !== 'refund' && kind !== 'other') throw unavailable()
  return { id: text(out['id']), chain: text(out['chain']), toAddress: text(out['toAddress']), asset: text(out['asset']), amount: units(out['amount']), kind }
}

function statusOf (value: unknown): DepositStatus | null {
  if (value === null) return null
  const status = object(value)
  return {
    inboundObserved: flag(status['inboundObserved']),
    inboundFinalised: flag(status['inboundFinalised']),
    swapPending: flag(status['swapPending']),
    swapFinalised: flag(status['swapFinalised']),
    outboundSigned: flag(status['outboundSigned']),
    plannedOutTxs: [],
    outTxs: list(status['outTxs']).map(outOf)
  }
}

/** The coins the transaction in `raw` spends, or null for bytes that are not one. */
function spentBy (raw: Uint8Array): ChainTransaction['inputs'] | null {
  try {
    const tx = Transaction.fromRaw(raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
    return Array.from({ length: tx.inputsLength }, (_, at) => {
      const { txid, index } = tx.getInput(at)
      if (txid === undefined || index === undefined) throw new Error('an input with no coin')
      return { txid: bytesToHex(txid), index }
    })
  } catch {
    return null
  }
}

export function createSwapReads (context: IntegrationCallContext, host: Pick<OrivonIntegrationHost, 'refusal'>): SwapReads {
  /** One function of a code this integration uses, asked for this call. A node's refusal is the swap's refusal; any other failure is thrown as it came. */
  async function ask (code: string, fn: string, args: readonly unknown[], proof?: 'only'): Promise<unknown> {
    const handle = await (proof === undefined ? context.use(code) : context.use(code, { proof })) as unknown as Readonly<Record<string, Call | undefined>> | null
    const call = handle?.[fn]
    if (call === undefined) throw unavailable()
    let answer: unknown
    try {
      answer = await call(...args)
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'invalid') throw host.refusal('a node refused the request')
      throw error
    }
    if (proof === undefined) return answer
    const proved = object(answer)
    if (proved['proven'] !== true) throw unavailable()
    return proved['value']
  }

  return {
    quote: async (request) => quoteOf(await ask(THORNODE_CODE, 'quote', [{
      fromAsset: request.from, toAsset: request.to, amount: request.amount.toString(),
      ...(request.destination === undefined ? {} : { destination: request.destination })
    }])),
    vaults: async () => list(await ask(THORNODE_CODE, 'inboundAddresses', [])).map(vaultOf),
    depositStatus: async (hash) => statusOf(await ask(THORNODE_CODE, 'depositStatus', [hash])),
    chainId: async () => count(await ask(ETH_READ_CODE, 'chainId', [])),
    code: async (address) => bytes(await ask(ETH_READ_CODE, 'getCode', [address, 'latest'], 'only')),
    receipt: async (txid) => {
      const found = await ask(ETH_READ_CODE, 'getTransactionReceipt', [txid], 'only')
      if (found === null) return null
      const receipt = object(found)
      return {
        transactionHash: text(receipt['transactionHash']),
        status: receipt['status'] === null ? null : count(receipt['status']),
        logs: list(receipt['logs']).map((value) => {
          const log = object(value)
          return { address: text(log['address']), topics: list(log['topics']).map(text), data: bytes(log['data']), ...(log['removed'] === true ? { removed: true } : {}) }
        })
      }
    },
    sender: async (txid) => {
      const found = await ask(ETH_READ_CODE, 'getTransaction', [txid], 'only')
      return found === null ? null : text(object(found)['from'])
    },
    bitcoinTransaction: async (txid) => {
      const found = await ask(BTC_READ_CODE, 'getTransaction', [txid])
      if (found === null) return null
      const answer = object(found)
      const raw = bytes(answer['raw'])
      const parsed = readSignedBitcoinTransaction(raw)
      const inputs = spentBy(raw)
      if (parsed === null || inputs === null) throw unavailable()
      return { txid: parsed.txid, confirmations: count(answer['confirmations']), outputs: parsed.outputs, inputs }
    }
  }
}
