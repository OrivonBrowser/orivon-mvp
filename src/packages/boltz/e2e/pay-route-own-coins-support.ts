// The Bitcoin half of a route spec for a person whose coins sit at the addresses of one seed on regtest: the main address, its change address
// and the receive addresses a Boltz refund was paid to. The payment is built by the wallet's own Crypto and signed by the signer's own handler
// over the fixtures' phrase, as the app does after the person confirms, and the explorer is the chain it reads and sends to.
import { hexToBytes } from '@noble/hashes/utils.js'
import { confirmedCoinsOf } from '../../../main/wallet/bitcoin-own-coins.js'
import type { SourceFor } from '../../../main/payments/executors/move-signer.js'
import type { BtcPort, PaymentPorts } from '../../../main/payments/executors/ports.js'
import type { SignRequest } from '../../../wallet/account.js'
import type { AnsweredKey } from '../../../wallet/crypto.js'
import { createBtcCrypto } from '../../wallet/btc/crypto.js'
import { buildCall } from '../../../wallet/btc/btc-build-call.js'
import { ECDSA_SCHEME } from '../../../wallet/btc/btc-paths.js'
import { namedOwnIndexes } from '../../../wallet/btc/own-inputs.js'
import { BIP84, MASTER_FINGERPRINT, ownAddress, privateKeyAt, publicKeyAt } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { signBtcPayload } from '../../../wallet/sign-payloads/btc.js'
import type { RegtestWallet } from '../../../../test/support/pay-route-bitcoin-support.js'

const REGTEST = (path: string): string => ownAddress(path, 'p2wpkh', 'regtest')

export interface SeedWallet {
  readonly ports: PaymentPorts
  /** The source the wallet names for a payment: its receive address, with the receive keys at the indexes a refund was paid to. */
  readonly source: SourceFor
  /** The receive address the payments are given, the one the payment is paid from. */
  readonly main: string
  /** Every signing request the wallet's Crypto prepared, as the Account saw it. */
  readonly requests: SignRequest[]
}

/**
 * A wallet of the fixtures' phrase on regtest over the chain of `chain`. Its payments spend the coins of the main address, of its change address
 * and of the receive address at each index of `refundIndexes`, the way the app's payments spend the addresses the wallet took for a refund.
 */
export function seedWallet (chain: RegtestWallet, refundIndexes: readonly number[]): SeedWallet {
  const main = REGTEST(BIP84(0, 0, 1))
  const addresses = [main, REGTEST(BIP84(0, 1, 1)), ...refundIndexes.map((index) => REGTEST(BIP84(index, 0, 1)))]
  const source = { accountId: 'main', path: BIP84(0, 0, 1), scheme: ECDSA_SCHEME, address: main }
  const readTransaction = async (txid: string): Promise<Uint8Array | null> => await chain.esplora.txHex(txid)
  const crypto = createBtcCrypto({ getTransaction: readTransaction })
  /** The keys the wallet pins for a request and hands the Crypto with the answer: the request's key, its change key and the receive key of each index a refund was paid to. */
  const answerKeys = (request: SignRequest): readonly AnsweredKey[] => [BIP84(0, 0, 1), BIP84(0, 1, 1), ...refundIndexes.map((index) => BIP84(index, 0, 1))].map((path) => ({ scheme: request.scheme, path, publicKey: publicKeyAt(path) }))
  const signer = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path: string) => { const key = privateKeyAt(path); return key.length === 0 ? null : key } }
  const requests: SignRequest[] = []

  const btc: BtcPort = {
    ...chain.btc,
    address: async () => main,
    coins: async () => await confirmedCoinsOf(addresses, async (_fn, args) => await chain.esplora.utxos(String(args[0]))),
    async build (outputs, feeRate, coins) {
      const built = await buildCall([(outputs as readonly { readonly address: string, readonly amountSats: number }[]).map((output) => ({ address: output.address, amountSats: output.amountSats })), feeRate, coins.map((coin) => ({ txid: coin.txid, index: coin.index, sats: coin.sats, address: coin.address }))], source, { publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: readTransaction, ownIndexes: refundIndexes })
      if (!built.ok) throw new Error(`the wallet's Crypto refused to build: ${built.reason}`)
      const { psbt, changeAddress } = built.result as { psbt: Uint8Array, changeAddress: string | null }
      return { psbt, changeAddress }
    }
  }

  const sign: PaymentPorts['sign'] = {
    ethereum: async () => { throw new Error('no Ethereum here') },
    async bitcoin (psbt) {
      const operation = { name: 'signTransaction', args: [psbt] }
      const prepared = await crypto.prepare(operation, source)
      if (!prepared.ok) throw new Error(`the wallet's Crypto refused to prepare: ${prepared.reason}`)
      // The receive indexes a payment spends beside its own are the wallet's to name, never the Crypto's.
      const named = namedOwnIndexes(prepared.request.payload, prepared.request.path, refundIndexes)
      const request = named.length === 0 ? prepared.request : { ...prepared.request, ownIndexes: named }
      requests.push(request)
      const signed = signBtcPayload(request, signer)
      if (!signed.ok) throw new Error(`the signer refused: ${signed.reason}`)
      const finished = await crypto.finish(operation, prepared.carry, signed.signature, answerKeys(prepared.request))
      const txHex = finished.ok ? (finished.result as { txHex?: unknown }).txHex : undefined
      if (typeof txHex !== 'string') throw new Error('the signature did not finish the transaction')
      return hexToBytes(txHex)
    },
    leafSpend: async () => { throw new Error('no leaf spend in this rig') }
  }
  const paying: SourceFor = async () => ({
    path: source.path, scheme: source.scheme, address: main, receive: refundIndexes.map((index) => ({ scheme: ECDSA_SCHEME, path: BIP84(index, 0, 1) })), key: async (ask) => publicKeyAt(ask.path)
  })
  return { ports: { eth: {} as PaymentPorts['eth'], btc, sign }, source: paying, main, requests }
}
