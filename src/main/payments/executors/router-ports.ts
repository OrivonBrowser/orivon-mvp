// The ports of the executors over the process's standards: every call is the payments principal's, made on behalf of the paying site, so the
// tracker names who caused it and the router meters it against that site. Reads go through the Ethereum and Bitcoin network codes and the
// person's nodes; a receipt is read with proof: only a node that says it checked the answer is asked.

import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { confirmedCoinsOf } from '../../wallet/bitcoin-own-coins.js'
import { MAINNET_CHAIN_ID, SEPOLIA_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import { encodeBalanceOf } from '../../../wallet/eth/eth-token-calls.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import type { SignedAs } from '../../../standards/call-context.js'
import { bytesOfHex } from '../../wallet/signed-bytes.js'
import type { ProvenRead, ProvenReadOptions } from '../../standards/routed-proven-read.js'
import { isUnreadableAnswer } from '../../standards/standard-router.js'
import type { StandardRouter } from '../../standards/standard-router.js'
import type { SignOperation } from './move-signer.js'
import type { PaymentPorts } from './ports.js'
import { LegError } from './executor.js'
import type { Payer } from './executor.js'
import type { BtcPort, EthLog, EthPort, EthReceipt, FreshAddress, SignPort } from './ports.js'
import { PortError } from './ports.js'

const ETH_READ = 'ETH_NET_0_1_READONLY'
const ETH_SEND = 'ETH_NET_0_1'
const BTC_READ = 'BTC_NET_0_1_READONLY'
const BTC_SEND = 'BTC_NET_0_1'
const BTC_WALLET = 'BTC_0_1'
const READ_MS = 15_000

export interface RouterPortsDeps {
  readonly callInternal: StandardRouter['callInternal']
  readonly provenRead: (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>
  /** The addresses the wallet pays Bitcoin from, given the receive address it gave: that address, its change address and the addresses the wallet took for the person's own receiving. */
  readonly ownBitcoinAddresses: (receive: string) => Promise<readonly string[]>
  /** A fresh address of the person's own for a later step to pay. Left out, no later step can be built. */
  readonly freshBitcoin?: (signal: AbortSignal) => Promise<FreshAddress>
}

const codeOf = (error: unknown): string | undefined => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : undefined
}

const unavailable = (): PortError => new PortError('unavailable')

/** An error of a read: whatever the router said, the leg only learns that the service did not answer. */
const readFailed = (): PortError => unavailable()

/**
 * A send's error: `invalid` is the network reading the bytes and refusing them. A `timeout`, a `closed` (the quit cut it off) and an answer the router could not
 * read are sends whose outcome is not known. Anything else sent nothing.
 */
function sendFailed (error: unknown): PortError {
  const code = codeOf(error)
  if (code === 'timeout' || code === 'closed' || isUnreadableAnswer(error)) return new PortError('unknown')
  return new PortError(code === 'invalid' ? 'rejected' : 'unavailable')
}

/** A signature's error: only the person's own no is `declined`; a sheet that closed or ran out of time unanswered is `cancelled`; an answer that is gone or refused is not the person's decision. */
export function signFailed (error: unknown): LegError {
  const code = codeOf(error)
  if (code === 'denied') return new LegError('declined', 'the person did not confirm the signature')
  if (code === 'closed' || code === 'timeout') return new LegError('cancelled', 'the signature sheet closed without an answer')
  if (code === 'invalid') return new LegError('refused', 'the wallet refused to sign this payment')
  return new LegError('unavailable', 'the wallet could not ask for the signature')
}

const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/

function quantity (value: unknown): bigint {
  if (typeof value !== 'string' || !QUANTITY.test(value)) throw unavailable()
  return BigInt(value)
}

function integer (value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw unavailable()
  return value
}

const bytesOf = (value: unknown): Uint8Array => {
  if (!(value instanceof Uint8Array)) throw unavailable()
  return value
}

function logOf (value: unknown): EthLog {
  const log = value as { address?: unknown, topics?: unknown, data?: unknown, removed?: unknown }
  if (typeof log?.address !== 'string' || !Array.isArray(log.topics) || !log.topics.every((topic) => typeof topic === 'string') || !(log.data instanceof Uint8Array)) throw unavailable()
  return { address: log.address, topics: log.topics as string[], data: log.data, ...(log.removed === true ? { removed: true } : {}) }
}

function receiptOf (value: unknown): EthReceipt | null {
  if (value === null) return null
  const receipt = value as { transactionHash?: unknown, status?: unknown, blockNumber?: unknown, logs?: unknown }
  if (typeof receipt?.transactionHash !== 'string' || !Array.isArray(receipt.logs)) throw unavailable()
  const status = receipt.status === null ? null : integer(receipt.status)
  return { transactionHash: receipt.transactionHash, status, blockNumber: integer(receipt.blockNumber), logs: receipt.logs.map(logOf) }
}

/** The name of a chain's network: none for mainnet, which is read by default; null for a chain no payment reads a node of. */
function networkOf (chainId: number): ProvenReadOptions['network'] | null {
  if (chainId === MAINNET_CHAIN_ID) return undefined
  return chainId === SEPOLIA_CHAIN_ID ? 'sepolia' : null
}

/** Where the person is asked: the payer's tab, or the wallet's page when the payer has none. */
const askedOn = (payer: Payer | undefined): { readonly sender?: number, readonly background?: true } => payer?.sender !== undefined ? { sender: payer.sender } : payer?.background === true ? { background: true } : {}

/** A call as the payments principal on behalf of the site at `origin`, asked on the payer's tab, or over the wallet's page when the payer has none. */
export function askAs (callInternal: RouterPortsDeps['callInternal'], origin: string): (code: string, fn: string, args: readonly unknown[], signal: AbortSignal, payer?: Payer) => Promise<unknown> {
  return async (code, fn, args, signal, payer) => {
    return await callInternal(PAYMENTS_PRINCIPAL, code, fn, args, { onBehalfOf: origin, signal, ...askedOn(payer) })
  }
}

/** The transaction in the answer of a signature: its bytes, or the hex text a coin's own answer names `txHex`. */
function transactionIn (answer: unknown): Uint8Array | undefined {
  if (answer instanceof Uint8Array) return answer.length === 0 ? undefined : answer
  return bytesOfHex((answer as { txHex?: unknown } | null | undefined)?.txHex)
}

/** Has the wallet show an operation to the person and the Account sign it, on the payer's tab. A transaction the Crypto gave no name is one nobody could follow, so it is not taken. */
export function signOver (callInternal: RouterPortsDeps['callInternal']): SignOperation {
  return async (code, operation, payer, signal) => {
    let named: SignedAs | undefined
    const answer = await callInternal(PAYMENTS_PRINCIPAL, code, operation.name, operation.args, { onBehalfOf: payer.origin, signal, ...askedOn(payer), signed: (as) => { named = as } }).catch((error: unknown) => { throw signFailed(error) })
    const raw = transactionIn(answer)
    if (raw === undefined || named === undefined) throw new LegError('refused', 'the wallet could not finish the transaction')
    return { raw, txid: named.id, ...(named.spends === undefined ? {} : { spends: named.spends }) }
  }
}

/** The address the wallet pays from, for this payer. */
export async function payingAddress (callInternal: RouterPortsDeps['callInternal'], code: string, payer: Payer, signal: AbortSignal): Promise<string> {
  const addresses = await askAs(callInternal, payer.origin)(code, 'getAddresses', [], signal, payer).catch(() => { throw readFailed() })
  const first: unknown = Array.isArray(addresses) ? addresses[0] : undefined
  if (typeof first !== 'string') throw unavailable()
  return first
}

export function createRouterPorts (deps: RouterPortsDeps): (origin: string) => PaymentPorts {
  return (origin) => {
    const ask = askAs(deps.callInternal, origin)
    const read = async (code: string, fn: string, args: readonly unknown[], signal: AbortSignal): Promise<unknown> => await ask(code, fn, args, signal).catch((error: unknown) => { throw error instanceof PortError ? error : readFailed() })

    const eth: EthPort = {
      chainId: async (signal) => integer(await read(ETH_READ, 'chainId', [], signal)),
      async address (payer: Payer, signal) {
        const addresses = await ask('ETH_0_1', 'getAddresses', [], signal, payer).catch(() => { throw readFailed() })
        const first = Array.isArray(addresses) ? addresses[0] : undefined
        if (typeof first !== 'string') throw unavailable()
        return first
      },
      async fees (signal) {
        try {
          const [price, tip] = await Promise.all([read(ETH_READ, 'gasPrice', [], signal), read(ETH_READ, 'maxPriorityFeePerGas', [], signal)])
          const priority = quantity(tip)
          const base = quantity(price) > priority ? quantity(price) - priority : 0n
          // Room for the base fee to double before the block lands, as wallets leave it.
          return { maxFeePerGas: base * 2n + priority, maxPriorityFeePerGas: priority }
        } catch {
          return null
        }
      },
      balance: async (address, signal) => quantity(await read(ETH_READ, 'getBalance', [address, 'latest'], signal)),
      async tokenBalance (token, address, signal) {
        const answer = await read(ETH_READ, 'call', [{ to: token, data: encodeBalanceOf(address) }, 'latest'], signal) as { data?: unknown } | null
        const data = answer?.data
        if (!(data instanceof Uint8Array) || data.length !== 32) throw unavailable()
        return data.reduce((sum, byte) => sum * 256n + BigInt(byte), 0n)
      },
      transactionCount: async (address, signal) => integer(await read(ETH_READ, 'getTransactionCount', [address, 'latest'], signal)),
      estimateGas: async (call, signal) => integer(await read(ETH_READ, 'estimateGas', [{
        from: call.from,
        to: call.to,
        ...(call.data === undefined ? {} : { data: call.data }),
        ...(call.value === undefined ? {} : { value: `0x${call.value.toString(16)}` })
      }, 'latest'], signal)),
      async send (raw, signal) {
        try {
          const id = await ask(ETH_SEND, 'sendRawTransaction', [raw], signal)
          if (typeof id !== 'string') throw new PortError('unknown')
          return id
        } catch (error) {
          throw error instanceof PortError ? error : sendFailed(error)
        }
      },
      isKnown: async (txid, signal) => (await read(ETH_READ, 'getTransaction', [txid], signal)) !== null,
      async receipt (txid, chainId, signal) {
        const network = networkOf(chainId)
        if (network === null) throw unavailable()
        const proven = await deps.provenRead('getTransactionReceipt', [txid], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: origin, signal, deadlineMs: READ_MS, proof: 'only', ...(network === undefined ? {} : { network }) }).catch(() => { throw readFailed() })
        const receipt = receiptOf(proven.value)
        return receipt === null ? null : { receipt, verified: proven.proven }
      },
      async input (txid, chainId, signal) {
        const network = networkOf(chainId)
        if (network === null) throw unavailable()
        const proven = await deps.provenRead('getTransaction', [txid], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: origin, signal, deadlineMs: READ_MS, proof: 'only', ...(network === undefined ? {} : { network }) }).catch(() => { throw readFailed() })
        if (proven.value === null) return null
        const found = proven.value as { hash?: unknown, input?: unknown }
        if (typeof found.hash !== 'string') throw unavailable()
        return { transactionHash: found.hash, input: bytesOf(found.input), verified: proven.proven }
      },
      async code (address, signal, network) {
        const answer = await deps.provenRead('getCode', [address, 'latest'], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: origin, signal, deadlineMs: READ_MS, proof: 'only', ...(network === undefined || network === 'mainnet' ? {} : { network: network as NonNullable<ProvenReadOptions['network']> }) }).catch(() => { throw readFailed() })
        // Whether a payout can reach an address rests on this answer, so one no node proved is no answer.
        if (!answer.proven) throw unavailable()
        return bytesOf(answer.value)
      }
    }

    const btc: BtcPort = {
      async address (payer: Payer, signal) {
        const addresses = await ask('BTC_0_1', 'getAddresses', [], signal, payer).catch(() => { throw readFailed() })
        const first = Array.isArray(addresses) ? addresses[0] : undefined
        if (typeof first !== 'string') throw unavailable()
        return first
      },
      async coins (address, signal) {
        const addresses = await deps.ownBitcoinAddresses(address).catch(() => [address])
        return await confirmedCoinsOf(addresses, async (fn, args) => await read(BTC_READ, fn, args, signal))
      },
      async feeRate (signal) {
        try {
          const fees = await read(BTC_READ, 'estimateFees', [], signal) as { fast?: unknown } | null
          return typeof fees?.fast === 'number' && Number.isFinite(fees.fast) ? fees.fast : null
        } catch {
          return null
        }
      },
      async build (outputs, feeRate, coins, payer, signal) {
        const built = await ask('BTC_0_1', 'buildTransaction', [outputs.map((output) => 'data' in output ? { data: output.data } : { address: output.address, amountSats: output.amountSats }), feeRate, coins], signal, payer).catch((error: unknown) => { throw signFailed(error) }) as { psbt?: unknown, changeAddress?: unknown } | null
        const changeAddress = built?.changeAddress
        if (changeAddress !== null && typeof changeAddress !== 'string') throw unavailable()
        return { psbt: bytesOf(built?.psbt), changeAddress }
      },
      async send (raw, signal) {
        try {
          const id = await ask(BTC_SEND, 'broadcastTransaction', [raw], signal)
          if (typeof id !== 'string') throw new PortError('unknown')
          return id
        } catch (error) {
          throw error instanceof PortError ? error : sendFailed(error)
        }
      },
      async confirmations (txid, signal) {
        const found = await read(BTC_READ, 'getTransaction', [txid], signal) as { confirmations?: unknown } | null
        return found === null ? null : integer(found.confirmations)
      },
      async raw (txid, signal) {
        const found = await read(BTC_READ, 'getTransaction', [txid], signal) as { raw?: unknown } | null
        return found === null ? null : bytesOf(found.raw)
      },
      async outspend (txid, index, signal) {
        const found = await read(BTC_READ, 'getOutspend', [txid, index], signal) as { spent?: unknown, txid?: unknown, confirmations?: unknown } | null
        if (found === null) return null
        if (found.spent === false) return { spent: false }
        if (found.spent !== true || typeof found.txid !== 'string' || !/^[0-9a-f]{64}$/.test(found.txid)) throw unavailable()
        return { spent: true, txid: found.txid, confirmations: integer(found.confirmations) }
      },
      async legKey (index, payer, signal) {
        const key = await ask(BTC_WALLET, 'legKey', [index], signal, payer).catch(() => { throw new LegError('unavailable', 'the wallet could not give the key of this payment') })
        if (!(key instanceof Uint8Array) || key.length !== 33) throw new LegError('unavailable', 'the wallet did not give the key of this payment')
        return key
      },
      freshAddress: async (signal) => deps.freshBitcoin === undefined ? { ok: false, reason: 'these ports give no fresh address' } : await deps.freshBitcoin(signal)
    }

    const sign: SignPort = {
      async ethereum (transaction, payer, signal) {
        const signed = await ask('ETH_0_1', 'signTransaction', [transaction], signal, payer).catch((error: unknown) => { throw signFailed(error) })
        if (!(signed instanceof Uint8Array)) throw new LegError('unavailable', 'the wallet did not return a signed transaction')
        return signed
      },
      async bitcoin (psbt, payer, signal) {
        const signed = await ask('BTC_0_1', 'signTransaction', [psbt], signal, payer).catch((error: unknown) => { throw signFailed(error) }) as { txHex?: unknown } | null
        const hex = signed?.txHex
        if (typeof hex !== 'string' || !/^(?:[0-9a-f]{2})+$/.test(hex)) throw new LegError('refused', 'the wallet could not finish the transaction')
        return Uint8Array.from(Buffer.from(hex, 'hex'))
      },
      async leafSpend (psbt, index, payer, signal, payeePath) {
        const signed = await ask(BTC_WALLET, 'signLeafSpend', payeePath === undefined ? [psbt, index] : [psbt, index, payeePath], signal, payer).catch((error: unknown) => { throw signFailed(error) }) as { txHex?: unknown } | null
        const hex = signed?.txHex
        const raw = typeof hex === 'string' && /^(?:[0-9a-f]{2})+$/.test(hex) ? Uint8Array.from(Buffer.from(hex, 'hex')) : undefined
        const read = raw === undefined ? null : readSignedBitcoinTransaction(raw)
        if (raw === undefined || read === null) throw new LegError('refused', 'the wallet could not finish the transaction')
        return { raw, txid: read.txid }
      }
    }

    return { eth, btc, sign }
  }
}
