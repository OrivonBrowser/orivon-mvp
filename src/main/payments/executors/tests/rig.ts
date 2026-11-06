// Fakes for the ports an executor reaches the world through, and a way to make the confirmed leg a real facilitator would hand over.
import { hexToBytes } from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { bytesToHex as viemHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { checkQuotedLeg } from '../../../../payments/check-quote.js'
import type { Facilitator } from '../../../../payments/facilitator.js'
import { createDirectTransferFacilitator } from '../../../../payments/facilitators/direct-transfer.js'
import type { AssetRef, LegRequest } from '../../../../payments/types.js'
import { encodeAddress } from '../../../../wallet/btc/btc-address.js'
import { buildPsbt, funding } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import { readPsbt, viewInputsForFee, viewOutputs } from '../../../../wallet/btc/psbt-inspect.js'
import { TRANSFER_TOPIC } from '../../../../wallet/eth/eth-token-calls.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import type { ConfirmedLeg, LegExecutor, Payer } from '../executor.js'
import { confirmedLeg, LegError } from '../executor.js'
import type { BtcPort, Coin, EthPort, EthReceipt, EthTransaction, Outspend, SignPort } from '../ports.js'
import { PortError } from '../ports.js'

export const NOW = 1_800_000_000_000
export const PAYER: Payer = { origin: 'https://shop.eth', sender: 7 }
export const PAYEE = '0x2222222222222222222222222222222222222222'
export const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
export const FEES = { maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }

const account = privateKeyToAccount(`0x${'11'.repeat(32)}`)
export const ETH_ADDRESS = account.address

const btcKey = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const own = p2wpkh(secp256k1.getPublicKey(btcKey, true))
const other = p2wpkh(secp256k1.getPublicKey(Uint8Array.from({ length: 32 }, (_, index) => index + 40), true))
export const BTC_ADDRESS = encodeAddress(own.script, 'mainnet') ?? ''
export const BTC_PAYEE = encodeAddress(other.script, 'mainnet') ?? ''
export const BTC_FUNDS = 1_000_000n

export const ask = (asset: AssetRef, amount: bigint): LegRequest => ({ from: asset, to: asset, amount })

export interface Settings { testNetworks: boolean, receiptsProvable: boolean }

export interface EthWorld {
  chain: number
  coin: bigint
  token: bigint
  count: number
  fees: typeof FEES | null
  gas: number | null
  sent: Uint8Array[]
  /** Every send that was tried, whatever it answered. */
  attempts: Uint8Array[]
  signs: number
  known: Set<string>
  receipts: Map<string, { receipt: EthReceipt, verified: boolean }>
  /** The input data of a mined transaction, by its id. */
  inputs: Map<string, { input: Uint8Array, verified: boolean }>
  sendError: PortError | null
  declines: boolean
  tamper: (transaction: EthTransaction) => EthTransaction
}

export function ethWorld (): { world: EthWorld, port: EthPort, sign: Pick<SignPort, 'ethereum'> } {
  const world: EthWorld = {
    chain: 1, coin: 10n ** 18n, token: 100_000_000n, count: 5, fees: FEES, gas: null, sent: [], attempts: [], signs: 0, known: new Set(), receipts: new Map(), inputs: new Map(),
    sendError: null, declines: false, tamper: (transaction) => transaction
  }
  const port: EthPort = {
    chainId: async () => world.chain,
    address: async () => ETH_ADDRESS,
    fees: async () => world.fees,
    balance: async () => world.coin,
    tokenBalance: async () => world.token,
    transactionCount: async () => world.count,
    estimateGas: async (call) => world.gas ?? (call.data === undefined ? 21_000 : 52_000),
    send: async (raw) => {
      world.attempts.push(raw)
      if (world.sendError !== null) throw world.sendError
      world.sent.push(raw)
      return 'accepted'
    },
    isKnown: async (txid) => world.known.has(txid),
    receipt: async (txid) => world.receipts.get(txid) ?? null,
    input: async (txid) => {
      const found = world.inputs.get(txid)
      return found === undefined ? null : { transactionHash: txid, ...found }
    }
  }
  const sign: Pick<SignPort, 'ethereum'> = {
    ethereum: async (asked) => {
      world.signs += 1
      if (world.declines) throw new LegError('declined', 'the person closed the sheet')
      const transaction = world.tamper(asked)
      const signed = await account.signTransaction({
        type: 'eip1559',
        chainId: transaction.chainId,
        nonce: transaction.nonce,
        to: transaction.to as `0x${string}`,
        value: transaction.value === undefined ? 0n : BigInt(transaction.value),
        ...(transaction.data === undefined ? {} : { data: viemHex(transaction.data) }),
        gas: BigInt(transaction.gas),
        maxFeePerGas: BigInt(transaction.maxFeePerGas),
        maxPriorityFeePerGas: BigInt(transaction.maxPriorityFeePerGas)
      })
      return hexToBytes(signed.slice(2))
    }
  }
  return { world, port, sign }
}

const word = (value: string): string => `0x${value.replace(/^0x/, '').toLowerCase().padStart(64, '0')}`

/** A mined transaction's receipt; `moved` adds the Transfer log of a token. */
export function receiptOf (txid: string, status: number | null, moved?: { token: string, to: string, amount: bigint, sender?: string }): EthReceipt {
  const logs = moved === undefined
    ? []
    : [{ address: moved.token, topics: [TRANSFER_TOPIC, word(moved.sender ?? ETH_ADDRESS), word(moved.to)], data: hexToBytes(moved.amount.toString(16).padStart(64, '0')) }]
  return { transactionHash: txid, status, blockNumber: 100, logs }
}

/** A coin of the paying address that a PSBT can prove: its id is that of the made-up transaction `salt` names, which the wallet's fake builds from and signs. */
export function fundedCoin (salt: number, sats = Number(BTC_FUNDS)): Coin {
  return { txid: funding([{ script: own.script, amount: BigInt(sats) }], salt).txid, index: 0, sats, address: BTC_ADDRESS }
}

export interface BtcWorld {
  rate: number | null
  coins: Coin[]
  /** The made-up transaction each coin of `coins` is an output of, by its id: `build` spends the first coin it is given, with that transaction as its proof. */
  salts: Map<string, number>
  feeSats: bigint
  sent: Uint8Array[]
  /** Every send that was tried, whatever it answered. */
  attempts: Uint8Array[]
  signs: number
  confirmations: Map<string, number>
  /** What spends an output, by `<txid>:<index>`: unspent unless a test says otherwise; null stands for a node that does not know the transaction the output is in. */
  outspends: Map<string, Outspend | null>
  /** While on, the node cannot say what spends an output. */
  outspendDown: boolean
  /** How many times the node was asked what spends an output. */
  outspendReads: number
  sendError: PortError | null
  declines: boolean
  changeAddress: string | null
  payTo: (script: Uint8Array) => Uint8Array
  tamperOutputs: (outputs: { script: Uint8Array, amount: bigint }[]) => { script: Uint8Array, amount: bigint }[]
}

export function btcWorld (): { world: BtcWorld, port: BtcPort, sign: Pick<SignPort, 'bitcoin'> } {
  const world: BtcWorld = {
    rate: 12, coins: [fundedCoin(1)], salts: new Map([[fundedCoin(1).txid, 1], [fundedCoin(2).txid, 2]]), feeSats: 2_000n, sent: [], attempts: [], signs: 0,
    confirmations: new Map(), outspends: new Map(), outspendDown: false, outspendReads: 0, sendError: null, declines: false, changeAddress: BTC_ADDRESS, payTo: (script) => script, tamperOutputs: (outputs) => outputs
  }
  const port: BtcPort = {
    address: async () => BTC_ADDRESS,
    coins: async () => world.coins,
    feeRate: async () => world.rate,
    build: async (outputs, _rate, coins) => {
      const paid = outputs.reduce((sum, output) => sum + BigInt(output.amountSats), 0n)
      const first = outputs[0]
      const destination = first === undefined ? other.script : world.payTo(other.script)
      const spent = coins[0]
      const funds = spent === undefined ? BTC_FUNDS : BigInt(spent.sats)
      const built = buildPsbt(
        [{ script: own.script, amount: funds, proof: true }],
        [{ script: destination, amount: paid }, { script: own.script, amount: funds - paid - world.feeSats }],
        { salt: spent === undefined ? 1 : world.salts.get(spent.txid) ?? 1 }
      )
      return { psbt: built.bytes, changeAddress: world.changeAddress }
    },
    send: async (raw) => {
      world.attempts.push(raw)
      if (world.sendError !== null) throw world.sendError
      world.sent.push(raw)
      return 'accepted'
    },
    confirmations: async (txid) => world.confirmations.get(txid) ?? null,
    outspend: async (txid, index) => {
      world.outspendReads += 1
      if (world.outspendDown) throw new PortError('unavailable')
      const key = `${txid}:${String(index)}`
      return world.outspends.has(key) ? world.outspends.get(key) ?? null : { spent: false }
    }
  }
  const sign: Pick<SignPort, 'bitcoin'> = {
    bitcoin: async (psbt) => {
      world.signs += 1
      if (world.declines) throw new LegError('declined', 'the person closed the sheet')
      const read = readPsbt(psbt)
      const spent = read === null ? undefined : viewInputsForFee(read)[0]
      const tx = new Transaction()
      tx.addInput({ txid: spent?.outpoint.split(':')[0] ?? '11'.repeat(32), index: 0, witnessUtxo: { script: own.script, amount: spent?.amount ?? BTC_FUNDS } })
      for (const output of world.tamperOutputs(read === null ? [] : viewOutputs(read).map((view) => ({ script: view.script, amount: view.amount })))) tx.addOutput({ script: output.script, amount: output.amount })
      tx.sign(btcKey)
      tx.finalize()
      return tx.extract()
    }
  }
  return { world, port, sign }
}

export interface Rig {
  readonly settings: Settings
  readonly eth: ReturnType<typeof ethWorld>
  readonly btc: ReturnType<typeof btcWorld>
  readonly facilitator: Facilitator
  /** The origin each use of the ports was for. */
  readonly origins: string[]
  /** The wall clock the executors read, from `NOW`, and how far it is stepped from the monotonic clock (`now - skew`): a test moves `now` to let time pass, and `now` with `skew` to step the wall clock alone. */
  readonly clock: { now: number, skew: number }
  /** A fresh executor over the same worlds: what the browser has after a restart. */
  executor: () => LegExecutor
  confirm: (request: LegRequest, destination: string, payer?: Payer) => Promise<ConfirmedLeg>
  signal: AbortSignal
}

export function rig (): Rig {
  const settings: Settings = { testNetworks: false, receiptsProvable: true }
  const eth = ethWorld()
  const btc = btcWorld()
  const origins: string[] = []
  const clock = { now: NOW, skew: 0 }
  const facilitator = createDirectTransferFacilitator({
    now: () => NOW,
    testNetworks: () => settings.testNetworks,
    receiptsProvable: () => settings.receiptsProvable,
    ethereumChain: async () => eth.world.chain,
    ethereumFees: async () => eth.world.fees,
    bitcoinFeeRate: async () => btc.world.rate
  })
  return {
    settings, eth, btc, facilitator, origins, clock, signal: new AbortController().signal,
    executor: () => createDirectTransferExecutor({ now: () => clock.now, monotonic: () => clock.now - clock.skew, testNetworks: () => settings.testNetworks, receiptsProvable: () => settings.receiptsProvable, portsFor: (origin) => { origins.push(origin); return { eth: eth.port, btc: btc.port, sign: { ...eth.sign, ...btc.sign } } } }),
    async confirm (request, destination, payer = PAYER) {
      const [quoted] = await facilitator.quote(request)
      const checked = checkQuotedLeg(quoted, request, facilitator, NOW, { maxQuoteLifetimeMs: 300_000 })
      if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
      const prepared = await facilitator.prepare(checked.leg, { destination })
      return confirmedLeg({ leg: checked.leg, prepared, destination, payer })
    }
  }
}
