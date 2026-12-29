import { bytesToHex } from '@noble/hashes/utils.js'
import { schnorr } from '@noble/curves/secp256k1'
import { Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { readPsbt } from '../../../coin-lib/btc/psbt-inspect.js'
import { readSpendingTransaction } from '../../../coin-lib/btc/swap-spend.js'
import { FALLBACK_REFUND_RATE, follow, PAID_WORDS, refundOf, SPENT_ELSEWHERE_WORDS, STATUS_BACKOFF_MS } from '../follow.js'
import { MAX_REFUND_FEE_RATE, REFUND_SEQUENCE } from '../refund.js'
import { spendIsSigned } from '../spend.js'
import { PREIMAGE } from './swap-builder.js'
import { chainOf, claim, depsOf, HEIGHT, lock, mine, node, OWN_ADDRESS, ownScript, sign, spend, TXID } from './lock-rig.js'
import type { Node } from './lock-rig.js'

const read = async (n: Node) => await follow(depsOf(n), lock, TXID)
const paid = { state: 'sent', proof: bytesToHex(PREIMAGE), delivered: '100000' }
const dueNode = (): Node => { const n = node(); mine(n); n.tip = HEIGHT; return n }
const refund = async (n: Node, rate = 12) => await refundOf(chainOf(n), lock, TXID, OWN_ADDRESS, rate)

describe('following a lock', () => {
  it('waits, saying from which block the coins can come back, while the lockup is unmined and Boltz has not paid, and reads the chain for no claim', async () => {
    const n = node()
    expect(await read(n)).toEqual({ state: 'waiting', words: `The coins can be taken back from block ${String(HEIGHT)} if the payment is not made.` })
    mine(n)
    n.historyCalls = 0
    expect((await read(n)).state).toBe('waiting')
    expect(n.historyCalls).toBe(0)
  })

  it('ends only when the claim on chain shows a preimage whose sha256 is the payment hash, whatever Boltz says', async () => {
    const n = node()
    mine(n)
    n.word = 'invoice.paid'
    expect((await read(n)).state).toBe('waiting')
    claim(n)
    expect(await read(n)).toEqual(paid)
  })

  it('does not end on a claim with another preimage that no block has, and offers the refund at the height', async () => {
    const n = node()
    mine(n)
    n.word = 'invoice.paid'
    claim(n, new Uint8Array(32).fill(0x66))
    expect((await read(n)).state).toBe('waiting')
    n.tip = HEIGHT
    expect((await read(n)).state).toBe('step')
  })

  it('does not end on a spend that shows no preimage and no signature of the lockup, whatever block the node gives it', async () => {
    const n = dueNode()
    n.confirmations.set(claim(n, new Uint8Array(32).fill(3)), 1)
    n.unmined = []
    expect((await read(n)).state).toBe('step')
  })

  it('reads the chain when Boltz cannot answer, backs off asking it, and never fails for it', async () => {
    const n = node()
    mine(n)
    n.down = true
    const skips = new Map<string, { failures: number, until: number }>()
    expect((await follow(depsOf(n, skips), lock, TXID)).state).toBe('waiting')
    expect(n.statusCalls).toBe(1)
    claim(n)
    expect(await follow(depsOf(n, skips), lock, TXID)).toEqual(paid)
    expect(n.statusCalls).toBe(1)
    n.now += STATUS_BACKOFF_MS + 1
    await follow(depsOf(n, skips), lock, TXID)
    expect(n.statusCalls).toBe(2)
  })

  it('counts the three words that say the invoice is paid, and no other', () => {
    expect([...PAID_WORDS].sort()).toEqual(['invoice.paid', 'transaction.claim.pending', 'transaction.claimed'])
  })

  it('finds the claim among payments to the public swap address', async () => {
    const n = node()
    mine(n)
    const dust = Array.from({ length: 12 }, (_, at) => at.toString(16).padStart(64, 'd'))
    const id = claim(n)
    n.listed = [TXID, ...dust, id]
    n.deposits = [TXID, ...dust]
    n.word = 'invoice.paid'
    expect(await read(n)).toEqual(paid)
  })
})

describe('the refund height', () => {
  it('offers the step for a lockup nobody claimed, by the tip of the person\'s own node, whatever Boltz says', async () => {
    const n = node()
    mine(n)
    n.word = 'invoice.paid'
    n.tip = HEIGHT - 1
    expect((await read(n)).state).toBe('waiting')
    n.down = true
    n.tip = HEIGHT
    expect((await read(n)).state).toBe('step')
  })

  it('asks Boltz nothing once the height is reached, so that a service that hangs cannot delay the way back', async () => {
    const n = dueNode()
    expect((await read(n)).state).toBe('step')
    claim(n)
    expect(await read(n)).toEqual(paid)
    expect(n.statusCalls).toBe(0)
  })

  it('ends paid when the claim is on chain at the height', async () => {
    const n = dueNode()
    claim(n)
    expect(await read(n)).toEqual(paid)
  })

  it('does not move on a tip it cannot read', async () => {
    const n = dueNode()
    n.unreadable.add('tip')
    expect((await read(n)).state).toBe('waiting')
  })

  it.each<[string, (n: Node) => void]>([
    ['the swap address cannot be listed, a swap address crowded with coins included', (n) => { n.unreadable.add('history').add('unspent') }],
    ['the node has no confirmation count and the swap address lists it with a height', (n) => { n.confirmations.set(TXID, 0) }]
  ])('offers the step when %s', async (_name, change) => {
    const n = dueNode()
    change(n)
    expect((await read(n)).state).toBe('step')
  })

  it.each<[string, (n: Node) => void]>([
    ['the node holds it in no block', (n) => { n.confirmations.set(TXID, 0); n.unmined = [TXID] }],
    ['the node holds its bytes, no block shows them and the address cannot be listed', (n) => { n.confirmations.set(TXID, 0); n.unreadable.add('history') }],
    ['neither the node nor the swap address shows it', (n) => { n.raws.delete(TXID); n.listed = []; n.utxos = [] }]
  ])('waits, its refund not due, when %s, and offers the step once a block has it', async (_name, change) => {
    const n = dueNode()
    change(n)
    expect((await read(n)).state).toBe('waiting')
    mine(n)
    n.unreadable.clear()
    const fresh = node()
    n.raws.set(TXID, fresh.raws.get(TXID) as Uint8Array)
    n.listed = [TXID]
    n.utxos = fresh.utxos
    expect((await read(n)).state).toBe('step')
  })
})

describe('the refund', () => {
  it('spends exactly the lockup at the kept height with the sequence that lets it count, and pays the address it is given', async () => {
    const n = dueNode()
    const psbt = await refund(n)
    expect(readPsbt(psbt)?.lockTime).toBe(HEIGHT)
    const signed = readSpendingTransaction(sign(psbt))
    expect(signed).toMatchObject({ lockTime: HEIGHT })
    expect(signed?.inputs).toHaveLength(1)
    expect(signed?.inputs[0]).toMatchObject({ txid: TXID, index: 1, sequence: REFUND_SEQUENCE })
    expect(signed?.outputs).toHaveLength(1)
    expect(signed?.outputs[0]?.script).toEqual(ownScript)
    expect(signed?.outputs[0]?.amount).toBeLessThan(BigInt(lock.lock))
  })

  it('is the same bytes each time it is built', async () => {
    const n = dueNode()
    expect(bytesToHex(await refund(n))).toBe(bytesToHex(await refund(n)))
  })

  it('pays the highest rate it accepts for an estimate above the bound, and the fallback for none', async () => {
    const fee = async (rate: number): Promise<bigint> => BigInt(lock.lock) - (readSpendingTransaction(sign(await refund(dueNode(), rate)))?.outputs[0]?.amount ?? 0n)
    expect(await fee(100_000)).toBe(await fee(MAX_REFUND_FEE_RATE))
    expect(await fee(100_000)).toBeLessThanOrEqual(500n * 200n)
    expect(await fee(0)).toBe(await fee(FALLBACK_REFUND_RATE))
    expect(await fee(Number.NaN)).toBeLessThan(5_000n)
  })

  it.each<[string, (n: Node) => void]>([
    ['before the height', (n) => { n.tip = HEIGHT - 1 }],
    ['against a lockup no block holds', (n) => { n.confirmations.set(TXID, 0); n.unmined = [TXID] }],
    ['when the lockup is gone from the node\'s list and nothing shows what spent it', (n) => { n.utxos = [] }],
    ['when the lockup holds another value than was kept', (n) => { n.utxos = [{ txid: TXID, index: 1, sats: lock.lock - 1 }] }],
    ['when Boltz has claimed it', (n) => { claim(n) }],
    ['when the coins cannot be listed and the chain shows what spent the lockup', (n) => { claim(n); n.unreadable.add('unspent') }]
  ])('is not built %s', async (_name, change) => {
    const n = dueNode()
    change(n)
    await expect(refund(n)).rejects.toThrow()
  })

  it('is not built twice over a lock its own refund has taken', async () => {
    const n = dueNode()
    spend(n, sign(await refund(n)))
    await expect(refund(n)).rejects.toThrow()
    expect((await read(n)).state).toBe('waiting')
  })

  it.each<[string, Array<'unspent' | 'history'>]>([['the coins', ['unspent']], ['neither the coins nor the history', ['unspent', 'history']]])('is built when %s of the swap address cannot be read', async (_name, reads) => {
    const n = dueNode()
    for (const each of reads) n.unreadable.add(each)
    expect(await refund(n)).toBeInstanceOf(Uint8Array)
  })

  it('reads as returned once a block has the refund, and not before', async () => {
    const n = dueNode()
    const id = spend(n, sign(await refund(n)))
    n.unmined = [id]
    expect((await read(n)).state).toBe('waiting')
    n.unmined = []
    expect(await read(n)).toEqual({ state: 'returned' })
  })

  it('does not read as returned a refund the person\'s key did not sign', async () => {
    const n = dueNode()
    const signed = sign(await refund(n))
    const signature = readSpendingTransaction(signed)?.inputs[0]?.witness[0] as Uint8Array
    const at = Buffer.from(signed).indexOf(signature)
    const altered = Uint8Array.from(signed)
    altered[at] = (altered[at] as number) ^ 1
    spend(n, altered)
    n.unmined = []
    expect((await read(n)).state).toBe('step')
  })

  it('refuses an address of another network and one that cannot be read', async () => {
    const n = dueNode()
    await expect(refundOf(chainOf(n), lock, TXID, 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080', 12)).rejects.toThrow()
    await expect(refundOf(chainOf(n), lock, TXID, 'nonsense', 12)).rejects.toThrow()
  })
})

describe('a spend of the lockup by the output\'s own key', () => {
  const KEY = new Uint8Array(32).fill(7)
  const outputKey = schnorr.getPublicKey(KEY)
  const held = { ...lock, outputKey, outputScript: Uint8Array.from([0x51, 0x20, ...outputKey]) }
  const spent = (signer: Uint8Array): Uint8Array => {
    const tx = new Transaction({ allowUnknownOutputs: true })
    tx.addInput({ txid: TXID, index: 1, witnessUtxo: { script: held.outputScript, amount: 100_000n } })
    tx.addOutput({ script: ownScript as Uint8Array, amount: 90_000n })
    const digest = tx.preimageWitnessV1(0, [held.outputScript], 0, [100_000n])
    tx.updateInput(0, { finalScriptWitness: [schnorr.sign(digest, signer)] }, true)
    return tx.extract()
  }

  it('is believed only when that key signed it', () => {
    expect(spendIsSigned(spent(KEY), 'other', 100_000n, held)).toBe(true)
    expect(spendIsSigned(spent(new Uint8Array(32).fill(8)), 'other', 100_000n, held)).toBe(false)
  })
})
