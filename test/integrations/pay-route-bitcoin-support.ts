// What the Bitcoin half of a payment spec reads of a regtest chain over an Esplora explorer on loopback.
import type { EsploraClient } from '../../src/packages/nodes/integration/esplora/client.js'
import type { BtcPort } from '../../src/main/payments/executors/ports.js'

/** What the executors' port reads of an Esplora explorer about the spender of an output: the spender's confirmations are counted against the explorer's tip, as the built-in node does. */
export const outspendOf = (esplora: EsploraClient): BtcPort['outspend'] => async (txid, index) => {
  const found = await esplora.outspend(txid, index)
  if (found === null) return null
  return found.spent ? { spent: true, txid: found.txid, confirmations: found.height === null ? 0 : Math.max(1, (await esplora.tip()) - found.height + 1) } : { spent: false }
}
