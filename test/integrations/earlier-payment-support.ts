// A saved Bitcoin payment whose transaction no node shows yet, written into a profile before the shell starts: at launch the runner hands it to the ledger of sends,
// and the payment sheet then names it to a page that asks to be paid at the same address. The transaction is hand-built bytes that read as one spending a coin.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Transaction } from '@scure/btc-signer'
import { hexToBytes } from '@noble/hashes/utils.js'
import { MAY_ARRIVE_FAILURE } from '../../src/main/payments/executors/executor.js'
import type { StoredPayment } from '../../src/main/payments/in-progress-model.js'
import { fileText } from '../../src/main/payments/in-progress-model.js'
import { BITCOIN_ASSET } from '../../src/payments/assets.js'
import { DIRECT_TRANSFER_ID } from '../../src/payments/facilitators/direct-transfer.js'

/** A Bitcoin address the page of the specs accepts and the earlier payment paid. */
export const BITCOIN_PAYEE = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
/** The address that sent it. */
export const BITCOIN_SENDER = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
/** The site it was made for. */
export const EARLIER_SITE = 'https://shop.example'

/** One input spending an unknown coin (its script a single OP_1), one output of 10 000 satoshis, no witness: a transaction the ledger can read the coins of. */
const SIGNED_HEX = `02000000${'01'}${'ab'.repeat(32)}${'00000000'}${'0151'}${'fdffffff'}${'01'}${'1027000000000000'}${'16'}${'0014'}${'cd'.repeat(20)}${'00000000'}`

export const EARLIER_TXID: string = Transaction.fromRaw(hexToBytes(SIGNED_HEX), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true }).id

const NOW = 1_800_000_000_000

/** The payment: 25.00 USD for `EARLIER_SITE`, paid by one Bitcoin step that was sent and that the network did not show for three days. */
export function earlierPayment (payee: string = BITCOIN_PAYEE): StoredPayment {
  return {
    id: '0123456789abcdef',
    payer: EARLIER_SITE,
    unit: { symbol: 'USD', decimals: 2 },
    amount: '25.00',
    waived: [],
    createdAt: NOW,
    legs: [{
      leg: {
        from: BITCOIN_ASSET,
        to: BITCOIN_ASSET,
        mechanism: 'transfer',
        input: 10_000n,
        output: 10_000n,
        fee: { asset: BITCOIN_ASSET, amount: 300n },
        expiresAt: NOW + 3_600_000,
        duration: { expected: 600, worst: 3_600 },
        custody: 'none',
        ifItFails: 'nothing is lost',
        facilitator: DIRECT_TRANSFER_ID,
        provider: 'orivon://builtin',
        score: 'not-rated',
        inputs: { custody: 'none', timelockBlocks: null, whoCanStop: ['you'] }
      },
      destination: payee,
      state: 'failed',
      held: {
        executor: 'direct-transfer', phase: 'failed', network: 'bitcoin', payer: EARLIER_SITE, from: BITCOIN_SENDER, signedHex: SIGNED_HEX, txid: EARLIER_TXID,
        expected: { kind: 'bitcoin', to: payee, amount: '10000' }, signedAt: NOW, broadcastAt: NOW, failure: MAY_ARRIVE_FAILURE
      },
      since: NOW
    }]
  }
}

/** Writes the saved payments of a profile with the one payment; the shell reads them at launch. */
export async function seedEarlierPayment (dir: string, payee: string = BITCOIN_PAYEE): Promise<void> {
  await mkdir(join(dir, 'payments'), { recursive: true })
  await writeFile(join(dir, 'payments', 'in-progress.json'), fileText([earlierPayment(payee)], []))
}
