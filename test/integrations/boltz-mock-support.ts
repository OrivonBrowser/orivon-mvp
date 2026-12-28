// What the specs of `window.webln` share on the Lightning side: a Boltz API on loopback standing in for api.boltz.exchange through the integration
// test seam (the Boltz node the profile added at its first start asks it, so a payment's quote never leaves this computer), the test build's fake
// Lightning leg that ends a payment with a known preimage, and invoices written for that preimage. A real swap against a Boltz service is the regtest spec's
// (e2e-pay-boltz-regtest.test.ts); this spec is about the page, the grant, the sheet and the receipt.
import { sha256 } from '@noble/hashes/sha2.js'
import { hexToBytes } from '@noble/hashes/utils.js'
import { buildInvoice, descriptionField, expiryField, paymentHashField, secretField } from '../../src/payments/tests/invoice-builder.js'
import { startBoltzMock } from '../support/devnets/boltz-mock.js'
import type { BoltzMock } from '../support/devnets/boltz-mock.js'
import { serverIdentity } from '../support/integration-servers.js'

/** The preimage the test build's fake Lightning leg ends with (`DEV_LIGHTNING_PREIMAGE` in src/main/payments/dev-fake-executor.ts). */
export const LEG_PREIMAGE = 'ab'.repeat(32)
export const LEG_HASH = sha256(hexToBytes(LEG_PREIMAGE))
/** What the invoice's own description says: a page writes it, so it must never be shown as the browser's words. */
export const INVOICE_DESCRIPTION = 'PAY-THE-SELLER-OR-ELSE'

export interface InvoiceOptions {
  /** The amount, in satoshis; none writes an invoice with no amount. */
  readonly sats?: number | null
  /** Seconds the invoice is good for, from `ageSeconds` ago. */
  readonly expirySeconds?: number
  readonly ageSeconds?: number
  /** The network prefix: `lnbcrt` is the main network of a build run on the Bitcoin regtest (`ORIVON_TEST_BITCOIN_NETWORK`). */
  readonly network?: 'lnbcrt' | 'lnbc' | 'lntb'
  readonly hash?: Uint8Array
}

/** An invoice for the leg's preimage (or another hash), signed with a key the test owns. Millisatoshi units: `n` is a tenth of a satoshi. */
export function invoiceOf (options: InvoiceOptions = {}): string {
  const sats = options.sats === undefined ? 2100 : options.sats
  const hrp = `${options.network ?? 'lnbcrt'}${sats === null ? '' : `${String(sats * 10)}n`}`
  return buildInvoice({
    hrp,
    timestamp: Math.floor(Date.now() / 1000) - (options.ageSeconds ?? 0),
    fields: [paymentHashField(options.hash ?? LEG_HASH), secretField(), descriptionField(INVOICE_DESCRIPTION), expiryField(options.expirySeconds ?? 7200)]
  })
}

/** The server the Boltz node's declaration names: the mock answers for it, over https, through the integration test seam. */
const BOLTZ_HOST = 'api.boltz.exchange'

export interface WeblnBoltz {
  readonly mock: BoltzMock
  /** The launch environment that makes the mock answer for the Boltz node's server, trusts its certificate, and runs the browser's payments on the Bitcoin regtest, whose invoices these are. */
  readonly env: Record<string, string>
  /** Stops the mock and removes the certificate. */
  readonly close: () => Promise<void>
}

export async function startWeblnBoltz (): Promise<WeblnBoltz> {
  const identity = serverIdentity([BOLTZ_HOST])
  const mock = await startBoltzMock({ tls: identity })
  return {
    mock,
    env: { ...identity.env({ [`${BOLTZ_HOST}:443`]: mock.port }), ORIVON_TEST_BITCOIN_NETWORK: 'regtest' },
    close: async () => { await mock.close(); identity.close() }
  }
}
