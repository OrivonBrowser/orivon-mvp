// What a leg of a facilitator must pay out and to whom, fixed before anything is signed: the amount and the destination the person confirmed, never what the facilitator answered. An address of Ethereum is
// judged by the browser's own literals, since funds sent to a contract it pins could not come back; that of a coin it cannot read by the Crypto of the coin; an invoice is kept by its payment hash.
import { bytesToHex } from '@noble/hashes/utils.js'
import { readDirectAsset } from '../../../payments/assets.js'
import { decodeBolt11 } from '../../../payments/bolt11.js'
import type { AssetRef, Leg } from '../../../payments/types.js'
import { isPinnedContract } from '../../../trust/claimed-calls.js'
import { parseAddress, toChecksumAddress } from '../../../trust/evm-address.js'
import { isTokenContract } from '../../../trust/payment-pins.js'
import { payeeJudge } from '../payee-judge.js'
import type { MoneyFor } from './crypto-port.js'
import type { Expected, Payer } from './executor.js'
import { LegError, refuse } from './executor.js'

/** A Lightning invoice is a destination of its own kind: nothing the browser reads shows it paid. */
const isInvoice = (asset: AssetRef): boolean => asset.code === 'LN_0_1' && asset.asset === 'BTC'

/** The payee as an address, or why funds sent there could not be taken back: not an address, the zero address, or a contract the browser pins (a token, a router, a stand-in a router reads). */
function readPayee (destination: string): { readonly address: string } | { readonly refused: string } {
  const bytes = parseAddress(destination)
  if (bytes === null) return { refused: 'not an Ethereum address' }
  if (bytes.every((byte) => byte === 0)) return { refused: 'the zero address cannot give funds back' }
  if (isPinnedContract(destination)) return { refused: 'that address is a contract that cannot give funds back' }
  return { address: toChecksumAddress(bytes) }
}

/** The payee of a payment, EIP-55, or a refusal when funds sent there could not be taken back. */
export function payableAddress (destination: string): string {
  const payee = readPayee(destination)
  return 'refused' in payee ? refuse(`the payee is not one that can be paid: ${payee.refused}`) : payee.address
}

/** The payee of a payout in a coin whose addresses the browser does not read, as its Crypto judges it. A Crypto that does not answer has said nothing of it. */
async function judgedPayee (money: MoneyFor, payer: Payer, asset: AssetRef, destination: string): Promise<string> {
  const verdict = await payeeJudge((code, signal) => money(code, payer.origin, signal))(asset, destination)
  if (verdict === 'unjudged') throw new LegError('unavailable', 'no Crypto of the coin said whether the payee can be paid')
  return verdict === 'refused' ? refuse('the payee is not a Bitcoin address') : destination
}

/** What the leg must pay out, from its output asset and destination; an invoice is kept by its payment hash. */
export async function expectedOf (money: MoneyFor, payer: Payer, leg: Leg, destination: string, inputChain: number | undefined, contracts: readonly string[]): Promise<Expected> {
  const amount = leg.output.toString()
  if (isInvoice(leg.to)) {
    try {
      return { kind: 'bitcoin', to: bytesToHex(decodeBolt11(destination).paymentHash), amount }
    } catch {
      return refuse('the invoice cannot be read')
    }
  }
  const out = readDirectAsset(leg.to)
  if (out === undefined) return refuse('the leg is not between assets that can be carried out here')
  if (out.kind === 'bitcoin') return { kind: 'bitcoin', to: await judgedPayee(money, payer, leg.to, destination), amount }
  if (out.test || (inputChain !== undefined && out.chainId !== inputChain)) return refuse('the leg is not between assets that can be carried out here')
  const payee = payableAddress(destination)
  if (out.kind === 'ether') return { kind: 'ether', to: payee, amount }
  // A token the quote named (the one that goes in, for its approval) is never a contract whose Transfer pays out. A deposit's quote names no contract at all, and then none is asked of the sender.
  return { kind: 'token', to: payee, amount, token: out.token.contract, ...(contracts.length === 0 ? {} : { senders: contracts.filter((named) => !isTokenContract(named)) }) }
}
