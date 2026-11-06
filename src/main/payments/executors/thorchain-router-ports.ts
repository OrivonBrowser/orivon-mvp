// THORChain's ports over the process's standards, beside the ones every payment has (`router-ports.ts`): THORNode's answers read back from
// the node standard (amounts travel as text and come back as bigints), the wallet's builder asked for a deposit that carries a memo, and a
// Bitcoin transaction read by id, whose id is computed from the bytes the node returned and never taken from the answer, and the code at an
// Ethereum address, taken only from an answer the light client checked.

import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { DepositStatus, OutTx, PlannedOutTx, SwapQuote } from '../../../payments/clients/thornode.js'
import type { AgreedVault } from '../../../payments/clients/thornode-quorum.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { createRouterPorts, signFailed } from './router-ports.js'
import type { RouterPortsDeps } from './router-ports.js'
import { PortError } from './ports.js'
import type { ThorchainPorts, ThornodePort } from './thorchain-ports.js'

const THORNODE = 'THORNODE_NET_0_1'
const BTC_READ = 'BTC_NET_0_1_READONLY'
const BTC = 'BTC_0_1'
const READ_MS = 15_000

const unavailable = (): PortError => new PortError('unavailable')

type Body = Readonly<Record<string, unknown>>

function body (value: unknown): Body {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unavailable()
  return value as Body
}

function units (value: unknown): bigint {
  if (typeof value !== 'string' || !/^\d{1,24}$/.test(value)) throw unavailable()
  return BigInt(value)
}

const optionalUnits = (value: unknown): bigint | null => value === null || value === undefined ? null : units(value)

function text (value: unknown): string {
  if (typeof value !== 'string') throw unavailable()
  return value
}

const optionalText = (value: unknown): string | null => value === null || value === undefined ? null : text(value)

function count (value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw unavailable()
  return value
}

function flag (value: unknown): boolean {
  if (typeof value !== 'boolean') throw unavailable()
  return value
}

function list (value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw unavailable()
  return value
}

function quoteOf (value: unknown): SwapQuote {
  const quote = body(value)
  const fees = body(quote['fees'])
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
  const vault = body(value)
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

function plannedOf (value: unknown): PlannedOutTx {
  const out = body(value)
  return { chain: text(out['chain']), toAddress: text(out['toAddress']), asset: text(out['asset']), amount: units(out['amount']), refund: flag(out['refund']) }
}

function outOf (value: unknown): OutTx {
  const out = body(value)
  const kind = out['kind']
  if (kind !== 'out' && kind !== 'refund' && kind !== 'other') throw unavailable()
  return { id: text(out['id']), chain: text(out['chain']), toAddress: text(out['toAddress']), asset: text(out['asset']), amount: units(out['amount']), kind }
}

function statusOf (value: unknown): DepositStatus | null {
  if (value === null) return null
  const status = body(value)
  return {
    inboundObserved: flag(status['inboundObserved']),
    inboundFinalised: flag(status['inboundFinalised']),
    swapPending: flag(status['swapPending']),
    swapFinalised: flag(status['swapFinalised']),
    outboundSigned: flag(status['outboundSigned']),
    plannedOutTxs: list(status['plannedOutTxs']).map(plannedOf),
    outTxs: list(status['outTxs']).map(outOf)
  }
}

export function createThorchainPorts (deps: RouterPortsDeps): (origin: string) => ThorchainPorts {
  const base = createRouterPorts(deps)
  return (origin) => {
    const ask = async (code: string, fn: string, args: readonly unknown[], signal: AbortSignal | undefined, sender?: number): Promise<unknown> =>
      await deps.callInternal(PAYMENTS_PRINCIPAL, code, fn, args, { onBehalfOf: origin, ...(signal === undefined ? {} : { signal }), ...(sender === undefined ? {} : { sender }) })
    const read = async (code: string, fn: string, args: readonly unknown[], signal: AbortSignal | undefined): Promise<unknown> => await ask(code, fn, args, signal).catch((error: unknown) => { throw error instanceof PortError ? error : unavailable() })

    const thornode: ThornodePort = {
      async quote (request, signal) {
        const asked = { fromAsset: request.from, toAsset: request.to, amount: request.amount.toString(), ...(request.destination === undefined ? {} : { destination: request.destination }), ...(request.refundAddress === undefined ? {} : { refundAddress: request.refundAddress }), ...(request.toleranceBps === undefined ? {} : { toleranceBps: request.toleranceBps }) }
        return quoteOf(await read(THORNODE, 'quote', [asked], signal))
      },
      inboundAddresses: async (signal) => list(await read(THORNODE, 'inboundAddresses', [], signal)).map(vaultOf),
      depositStatus: async (hash, signal) => statusOf(await read(THORNODE, 'depositStatus', [hash], signal))
    }

    return {
      ...base(origin),
      thornode,
      async buildDeposit (outputs, feeRate, coins, payer, signal) {
        const asked = outputs.map((output) => 'data' in output ? { data: output.data } : { address: output.address, amountSats: output.amountSats })
        const built = await ask(BTC, 'buildTransaction', [asked, feeRate, coins], signal, payer.sender).catch((error: unknown) => { throw signFailed(error) }) as { psbt?: unknown, changeAddress?: unknown } | null
        const changeAddress = built?.changeAddress
        if (!(built?.psbt instanceof Uint8Array) || (changeAddress !== null && typeof changeAddress !== 'string')) throw unavailable()
        return { psbt: built.psbt, changeAddress }
      },
      async code (address, signal, network) {
        const answer = await deps.provenRead('getCode', [address, 'latest'], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: origin, signal, deadlineMs: READ_MS, ...(network === undefined || network === 'mainnet' ? {} : { network }) }).catch(() => { throw unavailable() })
        // Whether a payout can reach an address rests on this answer, so one the light client did not check is no answer.
        if (!answer.proven || !(answer.value instanceof Uint8Array)) throw unavailable()
        return answer.value
      },
      async bitcoinTransaction (txid, signal) {
        const found = await read(BTC_READ, 'getTransaction', [txid], signal) as { raw?: unknown, confirmations?: unknown } | null
        if (found === null) return null
        const parsed = found.raw instanceof Uint8Array ? readSignedBitcoinTransaction(found.raw) : null
        if (parsed === null) throw unavailable()
        return { txid: parsed.txid, confirmations: count(found.confirmations), outputs: parsed.outputs }
      }
    }
  }
}
