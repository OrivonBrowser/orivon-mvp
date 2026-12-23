// Whether an address can be paid, as the active Crypto of its coin says: the browser knows no coin's address form. A Crypto that reads the text as another address than the one written (one with a blank
// around it, say) has not read this one, and only a difference of capital letters is the same address: what is shown and paid is what was asked for.
import { untilAborted } from '../../payments/compose.js'
import type { PayeeJudge } from '../../payments/types.js'
import type { CryptoMoney } from '../wallet/crypto-money.js'

const JUDGE_MS = 15_000

/** The judge of the payees of one site. `money` is asked for each address, so that a Crypto switched on or off since is the one of now. */
export const payeeJudge = (money: (code: string, signal: AbortSignal) => Pick<CryptoMoney, 'recipient'> | undefined): PayeeJudge => async (asset, to) => {
  const signal = AbortSignal.timeout(JUDGE_MS)
  const crypto = money(asset.code, signal)
  const answer = crypto === undefined ? undefined : await untilAborted(crypto.recipient(asset.asset, to), signal).catch((): undefined => undefined)
  if (answer?.ok !== true) return 'unjudged'
  return answer.value.ok && answer.value.address.toLowerCase() === to.toLowerCase() ? 'payable' : 'refused'
}

/** The judge while no payment can be made: nobody says anything of an address. */
export const NO_JUDGE: PayeeJudge = async () => await Promise.resolve('unjudged')
