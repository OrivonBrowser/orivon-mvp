// Fakes for the ports an executor reaches the world through, and a way to make the confirmed leg a real facilitator would hand over.
import { hexToBytes } from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { bytesToHex as viemHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { checkQuotedLeg } from '../../../../payments/check-quote.js'
import { BTC_KEY } from './rig-keys.js'
import type { Facilitator } from '../../../../payments/facilitator.js'
import { directExecutor, transferFacilitator, TRANSFER_ID } from '../../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import type { AssetRef, LegRequest } from '../../../../payments/types.js'
import { encodeAddress } from '../../../../packages/coin-lib/btc/btc-address.js'
import { readSignedBitcoinTransaction } from '../../../../packages/coin-lib/btc/btc-signed.js'
import { funding } from '../../../../packages/coin-lib/btc/tests/psbt-fixtures.js'
import { readPsbt, viewInputsForFee, viewOutputs } from '../../../../packages/coin-lib/btc/psbt-inspect.js'
import { TRANSFER_TOPIC } from '../../../../packages/coin-lib/eth/eth-token-calls.js'
import type { ConfirmedLeg, LegExecutor, Payer } from '../executor.js'
import { confirmedLeg, LegError } from '../executor.js'
import type { EthReceipt, EthTransaction } from '../ports.js'
import type { BtcNode as BtcPort, Coin, EthNode as EthPort, Outspend, SignNode as SignPort } from './rig-nodes.js'
import { PortError } from '../ports.js'
import type { UnresolvedSends } from '../unresolved-sends.js'

export const NOW = 1_800_000_000_000
export const PAYER: Payer = { origin: 'https://shop.eth', sender: 7 }
export const PAYEE = '0x2222222222222222222222222222222222222222'
export const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
export const FEES = { maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }

const account = privateKeyToAccount(`0x${'11'.repeat(32)}`)
export const ETH_ADDRESS = account.address

const own = p2wpkh(secp256k1.getPublicKey(BTC_KEY, true))
const other = p2wpkh(secp256k1.getPublicKey(Uint8Array.from({ length: 32 }, (_, index) => index + 40), true))
export const BTC_ADDRESS = encodeAddress(own.script, 'mainnet') ?? ''
export const BTC_PAYEE = encodeAddress(other.script, 'mainnet') ?? ''
export const BTC_PAYEE_SCRIPT = other.script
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
}

export function ethWorld (): { world: EthWorld, port: EthPort, sign: Pick<SignPort, 'ethereum'> } {
  const world: EthWorld = {
    chain: 1, coin: 10n ** 18n, token: 100_000_000n, count: 5, fees: FEES, gas: null, sent: [], attempts: [], signs: 0, known: new Set(), receipts: new Map(), inputs: new Map(),
    sendError: null, declines: false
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
    },
    code: async () => new Uint8Array()
  }
  const sign: Pick<SignPort, 'ethereum'> = {
    ethereum: async (transaction) => {
      world.signs += 1
      if (world.declines) throw new LegError('declined', 'the person closed the sheet')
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
  /** The whole transaction by its id, for the reads of a spender and of the transactions it spends from. */
  raws: Map<string, Uint8Array>
  /** While on, the node cannot say whether it knows a transaction, and cannot hand over its bytes. */
  readDown: boolean
  /** The made-up transaction each coin of `coins` is an output of, by its id. */
  salts: Map<string, number>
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
  /** The coins the wallet's signature spends, as `<txid>:<index>`, given those the PSBT it was handed names: the same unless a test says a wallet signs other coins. */
  signInputs: (outpoints: string[]) => string[]
}

export function btcWorld (): { world: BtcWorld, port: BtcPort, sign: Pick<SignPort, 'bitcoin' | 'leafSpend'> } {
  const world: BtcWorld = {
    rate: 12, coins: [fundedCoin(1)], raws: new Map(), readDown: false, salts: new Map([[fundedCoin(1).txid, 1], [fundedCoin(2).txid, 2]]), sent: [], attempts: [], signs: 0,
    confirmations: new Map(), outspends: new Map(), outspendDown: false, outspendReads: 0, sendError: null, declines: false, signInputs: (outpoints) => outpoints
  }
  /** The bytes a node has with no test saying so: of a transaction it shows, and of those that pay the coins the rig begins with. */
  const taken = (txid: string): Uint8Array | undefined => (world.confirmations.has(txid) ? world.sent.find((raw) => readSignedBitcoinTransaction(raw)?.txid === txid) : undefined) ??
    [...world.salts.values()].map((salt) => funding([{ script: own.script, amount: BTC_FUNDS }], salt)).find((made) => made.txid === txid)?.raw
  const port: BtcPort = {
    address: async () => BTC_ADDRESS,
    coins: async () => world.coins,
    feeRate: async () => world.rate,
    send: async (raw) => {
      world.attempts.push(raw)
      if (world.sendError !== null) throw world.sendError
      world.sent.push(raw)
      return 'accepted'
    },
    confirmations: async (txid) => {
      if (world.readDown) throw new PortError('unavailable')
      return world.confirmations.get(txid) ?? null
    },
    raw: async (txid) => {
      if (world.readDown) throw new PortError('unavailable')
      return world.raws.get(txid) ?? taken(txid) ?? null
    },
    outspend: async (txid, index) => {
      world.outspendReads += 1
      if (world.outspendDown) throw new PortError('unavailable')
      const key = `${txid}:${String(index)}`
      return world.outspends.has(key) ? world.outspends.get(key) ?? null : { spent: false }
    },
    legKey: async () => { throw new Error('no leg key in this rig') },
    freshAddress: async () => ({ ok: false as const, reason: 'no fresh address in this rig' })
  }
  const sign: Pick<SignPort, 'bitcoin' | 'leafSpend'> = {
    leafSpend: async () => { throw new Error('no leaf spend in this rig') },
    bitcoin: async (psbt) => {
      world.signs += 1
      if (world.declines) throw new LegError('declined', 'the person closed the sheet')
      const read = readPsbt(psbt)
      const spent = read === null ? [] : viewInputsForFee(read)
      const tx = new Transaction({ allowUnknownOutputs: true })
      const outpoints: Array<string | undefined> = spent.length === 0 ? [undefined] : world.signInputs(spent.map((view) => view.outpoint))
      for (const [at, outpoint] of outpoints.entries()) {
        const view = spent[at] ?? spent[0]
        tx.addInput({ txid: outpoint?.split(':')[0] ?? '11'.repeat(32), index: Number(outpoint?.split(':')[1] ?? 0), witnessUtxo: { script: own.script, amount: view?.amount ?? BTC_FUNDS } })
      }
      for (const output of read === null ? [] : viewOutputs(read)) tx.addOutput({ script: output.script, amount: output.amount })
      tx.sign(BTC_KEY)
      tx.finalize()
      return tx.extract()
    }
  }
  return { world, port, sign }
}

/** A coin of the paying address of `sats` satoshis that the wallet's fake can build from: its made-up funding transaction is the one `salt` names. */
export function coinOf (world: BtcWorld, salt: number, sats: number): Coin {
  const coin = fundedCoin(salt, sats)
  world.salts.set(coin.txid, salt)
  world.raws.set(coin.txid, funding([{ script: own.script, amount: BigInt(sats) }], salt).raw)
  return coin
}

export interface Spender {
  readonly txid: string
  readonly raw: Uint8Array
}

/**
 * A transaction that spends `coin` and pays someone else, as an earlier payment of this wallet or another wallet with the same seed would make it, and the node serves its bytes
 * and the bytes of the transaction the coin is an output of. `key` signs with another key, `corrupt` spoils the signature after it was made, `amount` tells two apart.
 */
export function spenderOf (world: BtcWorld, coin: Coin, options: { readonly key?: Uint8Array, readonly corrupt?: boolean, readonly amount?: bigint } = {}): Spender {
  const key = options.key ?? BTC_KEY
  const script = p2wpkh(secp256k1.getPublicKey(key, true)).script
  const tx = new Transaction()
  tx.addInput({ txid: coin.txid, index: coin.index, witnessUtxo: { script, amount: BigInt(coin.sats) } })
  tx.addOutput({ script: other.script, amount: options.amount ?? BigInt(coin.sats) - 5_000n })
  tx.sign(key)
  tx.finalize()
  const raw = tx.extract()
  const signature = tx.getInput(0).finalScriptWitness?.[0]
  let served = raw
  if (options.corrupt === true && signature !== undefined) {
    let at = 0
    while (at + signature.length <= raw.length && !signature.every((byte, offset) => raw[at + offset] === byte)) at += 1
    served = Uint8Array.from(raw)
    served[at + 10] = (served[at + 10] ?? 0) ^ 0xff
  }
  world.raws.set(tx.id, served)
  if (!world.raws.has(coin.txid)) world.raws.set(coin.txid, funding([{ script: own.script, amount: BigInt(coin.sats) }], world.salts.get(coin.txid) ?? 1).raw)
  return { txid: tx.id, raw: served }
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
  /** A fresh executor over the same worlds: what the browser has after a restart. `unresolved` is the ledger of sends it keeps, for a test to look into. */
  executor: (unresolved?: UnresolvedSends) => LegExecutor
  confirm: (request: LegRequest, destination: string, payer?: Payer) => Promise<ConfirmedLeg>
  signal: AbortSignal
}

export { directExecutor }

export function rig (): Rig {
  const settings: Settings = { testNetworks: false, receiptsProvable: true }
  const eth = ethWorld()
  const btc = btcWorld()
  const origins: string[] = []
  const clock = { now: NOW, skew: 0 }
  const facilitator = transferFacilitator({
    now: () => NOW,
    testNetworks: () => settings.testNetworks,
    receiptsProvable: () => settings.receiptsProvable,
    ethereumChain: async () => eth.world.chain,
    ethereumFees: async () => eth.world.fees,
    bitcoinFeeRate: async () => btc.world.rate
  })
  return {
    settings, eth, btc, facilitator, origins, clock, signal: new AbortController().signal,
    executor: (unresolved) => directExecutor({ now: () => clock.now, monotonic: () => clock.now - clock.skew, testNetworks: () => settings.testNetworks, receiptsProvable: () => settings.receiptsProvable, portsFor: (origin) => { origins.push(origin); return { eth: eth.port, btc: btc.port, sign: { ...eth.sign, ...btc.sign } } }, ...(unresolved === undefined ? {} : { unresolved }) }),
    async confirm (request, destination, payer = PAYER) {
      const [quoted] = await facilitator.quote(request)
      const checked = checkQuotedLeg(quoted, request, facilitator, NOW, { maxQuoteLifetimeMs: 300_000 })
      if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
      const prepared = await facilitator.prepare(checked.leg, { destination })
      return confirmedLeg({ leg: checked.leg, prepared, destination, payer })
    }
  }
}

/**
 * Whether a payment begun now waits for a hold on its address: begun, and cancelled after a pause with nothing signed. A payment that signs in the pause did not
 * wait; one that was cancelled in the ledger's queue did.
 */
export async function waitsForAddress (begin: (signal: AbortSignal) => Promise<unknown>, signs: () => number): Promise<boolean> {
  const before = signs()
  const cancel = new AbortController()
  const outcome = begin(cancel.signal).then(() => false, (caught: unknown) => caught instanceof LegError && caught.kind === 'unavailable')
  await new Promise((resolve) => setTimeout(resolve, 30))
  cancel.abort()
  return await outcome && signs() === before
}
