// The wallet of a rig as payments ask it: the paying source of each coin, and the Account's signature of what the Crypto built, named the way a Crypto's `finish` names it.
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { BITCOIN_CODE } from '../../../../payments/assets.js'
import { decodeAddress } from '../../../../packages/coin-lib/btc/btc-address.js'
import { coinOf } from '../../../../packages/coin-lib/btc/btc-paths.js'
import { readSignedBitcoinTransaction } from '../../../../packages/coin-lib/btc/btc-signed.js'
import { readSpendingTransaction } from '../../../../packages/coin-lib/btc/swap-spend.js'
import { readSignedTransaction } from '../../../../packages/coin-lib/eth/eth-signed.js'
import { LegError } from '../executor.js'
import type { SignOperation, SourceFor } from '../move-signer.js'
import type { EthTransaction } from '../ports.js'
import type { RigPorts as PaymentPorts, SignNode as SignPort } from './rig-nodes.js'
import { BTC_KEY } from './rig-keys.js'

/** The coins a signed transaction spends, as the Bitcoin Crypto names them, or undefined for bytes that are not one. */
export const signedInputs = (raw: Uint8Array): readonly string[] | undefined => readSpendingTransaction(raw)?.inputs.map(({ txid, index }) => `${txid}:${String(index)}`)

/** The path of a rig's Bitcoin address, on the network the address is for. */
const bitcoinPath = (address: string): string => `m/84'/${String(coinOf(decodeAddress(address)?.network ?? 'mainnet'))}'/0'/0/0`

/** The source a rig's wallet names: the address its ports give. The change address of a rig is the paying address itself, so `publicKey` is the key of both. */
export const rigSource = (portsFor: (payer: string) => { readonly eth: Pick<PaymentPorts['eth'], 'address'>, readonly btc: Pick<PaymentPorts['btc'], 'address'> }, publicKey: Uint8Array = secp256k1.getPublicKey(BTC_KEY, true)): SourceFor => async (code, payer, signal) => {
  const { eth, btc } = portsFor(payer.origin)
  if (code === BITCOIN_CODE) {
    const address = await btc.address(payer, signal)
    return { path: bitcoinPath(address), scheme: 'ecdsa', address, receive: [], key: async () => publicKey }
  }
  return { path: 'm/44\'/60\'/0\'/0/0', scheme: 'ecdsa', address: await eth.address(payer, signal), receive: [], key: async () => null }
}

export function rigSign (signs: (payer: string) => Pick<SignPort, 'ethereum' | 'bitcoin'>): SignOperation {
  return async (code, operation, payer, signal) => {
    const [asked] = operation.args
    const raw = code === BITCOIN_CODE ? await signs(payer.origin).bitcoin(asked as Uint8Array, payer, signal) : await signs(payer.origin).ethereum(asked as unknown as EthTransaction, payer, signal)
    const txid = (code === BITCOIN_CODE ? readSignedBitcoinTransaction(raw) : readSignedTransaction(raw))?.txid
    if (txid === undefined) throw new LegError('refused', 'the wallet could not finish the transaction')
    const spends = code === BITCOIN_CODE ? signedInputs(raw) : undefined
    return { raw, txid, ...(spends === undefined ? {} : { spends }) }
  }
}
