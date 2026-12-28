// The judge of payees the payments' tests use: the real question of the browser over the money functions of the wallet package's Cryptos, which read an address with no node.
import type { PayeeJudge } from '../../../payments/types.js'
import { rigMoney } from '../executors/tests/rig-money.js'
import { readOffer } from '../pay-offer.js'
import type { Offer } from '../pay-offer.js'
import { payeeJudge } from '../payee-judge.js'

const money = rigMoney(() => ({}) as never)

export const PAYEES: PayeeJudge = payeeJudge((code, signal) => money(code, 'https://shop.eth', signal))

/** A request the tests know to be a good one, read as the browser reads it. */
export async function goodOffer (request: Parameters<typeof readOffer>[0], now: number): Promise<Extract<Offer, { readonly ok: true }>> {
  const read = await readOffer(request, now, PAYEES)
  if (!read.ok) throw new Error(read.message)
  return read
}
