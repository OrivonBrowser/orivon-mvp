import type { BoltzSwapRecord } from '../../../payments/facilitators/boltz.js'

/** A swap record that holds, numbered `n`: its id, address, refund index and payment hash all follow the number. */
export function record (n: number, extra: Partial<BoltzSwapRecord> = {}): BoltzSwapRecord {
  const id = `swap${String(n).padStart(4, '0')}`
  return {
    id,
    network: 'mainnet',
    createdAt: 1_700_000_000_000 + n,
    invoice: `lnbc1${'q'.repeat(40)}${String(n)}`,
    paymentHash: n.toString(16).padStart(64, '0'),
    invoiceSats: 50_000,
    refundIndex: n,
    refundPublicKey: `02${'ab'.repeat(32)}`,
    claimPublicKey: `03${'cd'.repeat(32)}`,
    timeoutBlockHeight: 870_000 + n,
    expectedAmount: 50_300,
    address: `bc1p${String(n).padStart(20, 'q')}`,
    internalKey: 'ef'.repeat(32),
    merkleRoot: '12'.repeat(32),
    outputKey: '34'.repeat(32),
    claimLeaf: '56'.repeat(40),
    refundLeaf: '78'.repeat(36),
    ...extra
  }
}
