// The Bitcoin half of a payment spec on regtest: a wallet that owns one key, the port an executor reaches the chain through, over an Esplora explorer on
// loopback, and the reads of the chain a facilitator's page is given as the code it uses. The wallet signs what the executors ask it to, as the person's
// wallet does after the person confirms.
import { secp256k1 } from '@noble/curves/secp256k1'
import { hexToBytes } from '@noble/hashes/utils.js'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { createEsploraClient } from '../../src/packages/nodes/integration/esplora/client.js'
import type { EsploraClient } from '../../src/packages/nodes/integration/esplora/client.js'
import { PortError } from '../../src/main/payments/executors/ports.js'
import type { BtcOutput, BtcPort, Coin, SignPort } from '../../src/main/payments/executors/ports.js'
import { encodeAddress } from '../../src/wallet/btc/btc-address.js'
import { dataScriptOf } from '../../src/wallet/btc/btc-build.js'

/** The parameters of regtest addresses, for the library that writes them. */
export const REGTEST = { bech32: 'bcrt', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef }
/** What every transaction the wallet builds leaves to the miners; regtest relays from one satoshi per virtual byte. */
const FEE_SATS = 1_000n

export interface RegtestWallet {
  readonly address: string
  readonly script: Uint8Array
  /** The key of the address, which a payment is built with. */
  readonly publicKey: Uint8Array
  readonly esplora: EsploraClient
  readonly btc: BtcPort
  /** The functions of the Bitcoin read code, as the person's own node answers them. */
  readonly reads: Record<string, (...args: any[]) => Promise<unknown>>
  readonly signBitcoin: SignPort['bitcoin']
}

/** What the executors' port reads of an Esplora explorer about the spender of an output: the spender's confirmations are counted against the explorer's tip, as the built-in node does. */
export const outspendOf = (esplora: EsploraClient): BtcPort['outspend'] => async (txid, index) => {
  const found = await esplora.outspend(txid, index)
  if (found === null) return null
  return found.spent ? { spent: true, txid: found.txid, confirmations: found.height === null ? 0 : Math.max(1, (await esplora.tip()) - found.height + 1) } : { spent: false }
}

/** The address of a key made of 32 consecutive bytes from `first`, which no spec of the repository uses for another. */
export function regtestKey (first: number): { readonly key: Uint8Array, readonly script: Uint8Array, readonly address: string } {
  const key = Uint8Array.from({ length: 32 }, (_, index) => index + first)
  const script = p2wpkh(secp256k1.getPublicKey(key, true)).script
  return { key, script, address: encodeAddress(script, 'regtest') ?? '' }
}

/** A wallet over the explorer at `api` that holds the coins sent to the address of `regtestKey(first)`. */
export function regtestWallet (api: string, first = 7): RegtestWallet {
  const { key, script, address } = regtestKey(first)
  const esplora = createEsploraClient({ fetch: async (url, init) => await fetch(url, init), endpoints: [api] })

  async function confirmations (txid: string): Promise<number | null> {
    if (await esplora.txHex(txid) === null) return null
    const status = await esplora.tx(txid)
    if (status === null) return null
    return status.confirmed && status.height !== null ? (await esplora.tip()) - status.height + 1 : 0
  }

  /** A transaction spending every coin given into `outputs`, with the change back to the wallet. */
  async function psbtFor (outputs: readonly BtcOutput[], coins: readonly Coin[]): Promise<{ psbt: Uint8Array, changeAddress: string }> {
    const tx = new Transaction({ allowUnknownOutputs: true })
    let held = 0n
    for (const coin of coins) {
      tx.addInput({ txid: coin.txid, index: coin.index, nonWitnessUtxo: (await esplora.txHex(coin.txid)) as Uint8Array, witnessUtxo: { script, amount: BigInt(coin.sats) } })
      held += BigInt(coin.sats)
    }
    let paid = 0n
    for (const output of outputs) {
      if ('data' in output) {
        tx.addOutput({ script: dataScriptOf(hexToBytes(output.data)), amount: 0n })
      } else {
        tx.addOutputAddress(output.address, BigInt(output.amountSats), REGTEST)
        paid += BigInt(output.amountSats)
      }
    }
    tx.addOutput({ script, amount: held - paid - FEE_SATS })
    return { psbt: tx.toPSBT(0), changeAddress: address }
  }

  const btc: BtcPort = {
    address: async () => address,
    coins: async (owner) => (await esplora.utxos(owner)).map((coin) => ({ txid: coin.txid, index: coin.index, sats: coin.sats, address: owner })),
    feeRate: async () => 2,
    build: async (outputs, _rate, coins) => await psbtFor(outputs, coins),
    send: async (raw) => await esplora.broadcast(raw).catch((error: { failure?: string }) => { throw new PortError(error.failure === 'invalid' ? 'rejected' : 'unavailable') }),
    confirmations: async (txid) => await confirmations(txid),
    raw: async (txid) => await esplora.txHex(txid),
    outspend: outspendOf(esplora),
    legKey: async () => { throw new Error('no leg key in this rig') },
    freshAddress: async () => ({ ok: false as const, reason: 'no fresh address in this rig' })
  }

  return {
    address,
    script,
    publicKey: secp256k1.getPublicKey(key, true),
    esplora,
    btc,
    reads: {
      getBlockHeight: async () => await esplora.tip(),
      getUTXOs: async (owner: string) => (await esplora.utxos(owner)).map((coin) => ({ txid: coin.txid, index: coin.index, sats: coin.sats })),
      getAddressHistory: async (owner: string) => (await esplora.addressTxs(owner)).map((touch) => ({ txid: touch.txid, sats: touch.sats, height: touch.height !== null && touch.height > 0 ? touch.height : null })),
      async getTransaction (txid: string) {
        const raw = await esplora.txHex(txid)
        const seen = await confirmations(txid)
        return raw === null || raw === undefined || seen === null ? null : { raw, confirmations: seen }
      }
    },
    signBitcoin: async (psbt) => {
      const tx = Transaction.fromPSBT(psbt, { allowUnknownOutputs: true })
      tx.sign(key)
      tx.finalize()
      return tx.extract()
    }
  }
}

/** Mines a block every `everyMs`, as time on a chain does while a payment waits; the function it answers stops it and waits for the block in hand. */
export function keepMining (chain: { readonly mine: (blocks: number) => Promise<unknown> }, everyMs = 2000): () => Promise<void> {
  let running = true
  const loop = (async () => {
    while (running) {
      await new Promise<void>((resolve) => { setTimeout(resolve, everyMs) })
      if (running) await chain.mine(1).catch(() => {})
    }
  })()
  return async () => {
    running = false
    await loop
  }
}

/** The first answer of `look` that is not undefined, asked every half second; an error saying `what` and `context()` when none comes in `ms`. */
export async function untilFound<T> (look: () => Promise<T | undefined>, what: string, context: () => string = () => '', ms = 180_000): Promise<T> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const found = await look().catch(() => undefined)
    if (found !== undefined) return found
    await new Promise<void>((resolve) => { setTimeout(resolve, 500) })
  }
  throw new Error(`${what} did not come in ${String(ms / 1000)} s. ${context()}`)
}
