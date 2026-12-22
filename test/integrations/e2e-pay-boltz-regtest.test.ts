// The refund of a Boltz swap against real chains. Opt-in and skipped, with the reason printed, unless ORIVON_DEVNETS=1 is set and Docker
// answers (test/support/devnets/README.md); it drives the swap code of the Boltz package over Node's own fetch and a real bitcoind, so it needs no
// Electron build.
//
// The first block runs on the Bitcoin regtest of the Esplora image and proves what the refund depends on: a signed refund is refused as
// non-final one block before the swap's refund height, the same bytes are accepted at it, and they pay the person's own address. The second
// block needs Boltz's regtest image (ORIVON_BOLTZ_REGTEST_IMAGE, an image that serves the Boltz API; the public boltz/regtest has only the nodes): the real service makes the swap the package
// rebuilds, pays an invoice of the second Lightning node when the exact amount is locked, and holds an under-paid lockup until the refund.
//
//   ORIVON_DEVNETS=1 npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-boltz-regtest.test.ts
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { Transaction } from '@scure/btc-signer'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../src/contracts/index.js'
import { createBoltzClient } from '../../src/packages/boltz/integration/client.js'
import { BOLTZ_CODE, BTC_READ_CODE } from '../../src/packages/boltz/integration/declaration.js'
import { readKeep } from '../../src/packages/boltz/integration/keep.js'
import type { Lock } from '../../src/packages/boltz/integration/keep.js'
import { claimLeafScript, refundLeafScript, swapOutput } from '../../src/packages/boltz/integration/lock-tree.js'
import { BITCOIN, createSwapRow, LIGHTNING } from '../../src/packages/boltz/integration/swap-row.js'
import { decodeAddress, encodeAddress } from '../../src/wallet/btc/btc-address.js'
import { buildSwapRefund, finishRefund, inspectSwapRefund, refundDigest } from '../../src/wallet/btc/swap-refund.js'
import type { Lockup, RefundTree } from '../../src/wallet/btc/swap-refund.js'
import { skipReason } from '../support/devnets/anvil.js'
import { startBitcoindEsplora } from '../support/devnets/bitcoind-esplora.js'
import type { BitcoindEsplora } from '../support/devnets/bitcoind-esplora.js'
import { imageReason, startBoltzRegtest } from '../support/devnets/boltz-regtest.js'
import type { BoltzRegtest } from '../support/devnets/boltz-regtest.js'

const SKIP = skipReason()
if (SKIP !== undefined) console.log(`[devnets] e2e-pay-boltz-regtest is skipped: ${SKIP}`)
const SKIP_BOLTZ = SKIP ?? imageReason()
if (SKIP === undefined && SKIP_BOLTZ !== undefined) console.log(`[devnets] the Boltz block of e2e-pay-boltz-regtest is skipped: ${SKIP_BOLTZ}`)

const REFUND_PRIVATE = new Uint8Array(32).fill(9)
const REFUND_PUBLIC = secp256k1.getPublicKey(REFUND_PRIVATE, true)
const REFUND_RATE = 5

interface Chain {
  readonly cli: (...args: string[]) => Promise<string>
  readonly mine: (blocks: number) => Promise<unknown>
}

/** The refund of `lockup`, signed with the refund key the way the Account signs it, as the hex of the finished transaction. */
function signedRefund (tree: RefundTree, outputKey: Uint8Array, lockup: Lockup, payScript: Uint8Array): string {
  const built = buildSwapRefund(tree, outputKey, lockup, payScript, REFUND_RATE)
  if (!built.ok) throw new Error(`the refund was not built: ${built.reason}`)
  const read = inspectSwapRefund(built.psbt, REFUND_PUBLIC)
  if (!read.ok) throw new Error(`the refund was not read: ${read.reason}`)
  const finished = finishRefund(read, schnorr.sign(refundDigest(read), REFUND_PRIVATE, new Uint8Array(32)))
  return bytesToHex(Transaction.fromPSBT(finished, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true }).extract())
}

/** The outpoint of `txid` that pays `address`. */
async function lockupOf (chain: Chain, txid: string, address: string): Promise<Lockup> {
  const wallet = JSON.parse(await chain.cli('gettransaction', txid, 'true', 'true')) as { decoded: { vout: { value: number, n: number, scriptPubKey: { address?: string } }[] } }
  const out = wallet.decoded.vout.find((candidate) => candidate.scriptPubKey.address === address)
  if (out === undefined) throw new Error('the lockup pays another address')
  return { txid, vout: out.n, sats: BigInt(Math.round(out.value * 100_000_000)) }
}

/** One block before the refund height bitcoind refuses the refund as non-final; at the height it takes the same bytes, and they pay `payee`. */
async function proveRefundHeight (chain: Chain, tree: RefundTree, outputKey: Uint8Array, lockup: Lockup): Promise<void> {
  const payee = await chain.cli('getnewaddress', '', 'bech32')
  const payScript = decodeAddress(payee)?.script ?? new Uint8Array()
  const hex = signedRefund(tree, outputKey, lockup, payScript)
  const tip = async (): Promise<number> => Number(await chain.cli('getblockcount'))
  const behind = tree.timeoutBlockHeight - 1 - await tip()
  expect(behind).toBeGreaterThanOrEqual(0)
  if (behind > 0) await chain.mine(behind)

  expect(await tip()).toBe(tree.timeoutBlockHeight - 1)
  const early = JSON.parse(await chain.cli('testmempoolaccept', JSON.stringify([hex]))) as { allowed: boolean, 'reject-reason'?: string }[]
  expect(early[0]).toMatchObject({ allowed: false })
  expect(early[0]?.['reject-reason']).toMatch(/non-final/)

  await chain.mine(1)
  const late = JSON.parse(await chain.cli('testmempoolaccept', JSON.stringify([hex]))) as { allowed: boolean }[]
  expect(late[0]).toMatchObject({ allowed: true })
  await chain.cli('sendrawtransaction', hex)
  await chain.mine(1)
  const received = Number(await chain.cli('getreceivedbyaddress', payee, '1'))
  expect(Math.round(received * 100_000_000)).toBeGreaterThan(Number(lockup.sats) - 2_000)
  expect(Math.round(received * 100_000_000)).toBeLessThan(Number(lockup.sats))
}

describe('the refund height of a swap on a real Bitcoin chain', () => {
  let net: BitcoindEsplora
  beforeAll(async () => {
    if (SKIP !== undefined) return
    net = await startBitcoindEsplora()
  }, 240_000)
  afterAll(async () => { await net?.stop() })

  it.skipIf(SKIP !== undefined)('is refused as non-final one block before, accepted at it, and pays the person\'s own address', async () => {
    await net.mine(101)
    const serviceKey = secp256k1.getPublicKey(new Uint8Array(32).fill(3), true)
    const hash = sha256(new Uint8Array(32).fill(0x21))
    const timeoutBlockHeight = Number(await net.cli('getblockcount')) + 12
    const claimLeaf = claimLeafScript(hash, serviceKey)
    const refundLeaf = refundLeafScript(REFUND_PUBLIC, timeoutBlockHeight)
    const output = swapOutput(serviceKey, REFUND_PUBLIC, claimLeaf, refundLeaf)
    const address = encodeAddress(Uint8Array.from([0x51, 0x20, ...output.outputKey]), 'regtest') ?? ''
    expect(address).toMatch(/^bcrt1p/)

    const txid = await net.fund(address, 100_000)
    await net.mine(1)
    const lockup = await lockupOf(net, txid, address)
    expect(lockup.sats).toBe(100_000n)
    await proveRefundHeight(net, { refundPublicKey: REFUND_PUBLIC, timeoutBlockHeight, internalKey: output.internalKey, claimLeaf }, output.outputKey, lockup)
  }, 240_000)
})

describe('a swap made by a real Boltz', () => {
  let boltz: BoltzRegtest
  beforeAll(async () => {
    if (SKIP_BOLTZ !== undefined) return
    boltz = await startBoltzRegtest()
  }, 400_000)
  afterAll(async () => { await boltz?.stop() })

  /** A client of the real service, over Node's own fetch. */
  const serviceOf = (): ReturnType<typeof createBoltzClient> => createBoltzClient({ fetch: async (url, init) => await fetch(url, init as RequestInit), endpoint: boltz.api })

  /** What the facilitator keeps after the real service made a swap for a new invoice of the second node. */
  async function swapFor (sats: number): Promise<{ lock: Lock, paymentHash: string }> {
    const service = serviceOf()
    const answers: Record<string, Record<string, unknown>> = {
      [BOLTZ_CODE]: { pairs: async () => await service.pairs(), createSubmarine: async (request: Parameters<typeof service.createSubmarine>[0]) => await service.createSubmarine(request) },
      [BTC_READ_CODE]: { getBlockHeight: async () => Number(await boltz.cli('getblockcount')) }
    }
    const context = { use: async (code: string) => answers[code], signal: new AbortController().signal } as unknown as IntegrationCallContext
    const row = createSwapRow({ refusal: (words) => new Error(words) }, { network: 'regtest' })
    const call = async (fn: string, ...args: unknown[]): Promise<Record<string, unknown>> => await (row[fn] as (...all: unknown[]) => Promise<Record<string, unknown>>)(context, ...args)
    const quoted = await call('quote', { from: BITCOIN, to: LIGHTNING, amount: String(sats) })
    const [leg] = quoted['legs'] as unknown[]
    if (leg === undefined) throw new Error('nothing was quoted')
    const made = await boltz.invoice(sats)
    const prepared = await call('prepare', leg, { destination: made.invoice, refundKey: bytesToHex(REFUND_PUBLIC) })
    const lock = readKeep(prepared['keep'])
    if (lock === null) throw new Error(`the facilitator kept no swap: ${JSON.stringify(prepared)}`)
    return { lock, paymentHash: made.paymentHash }
  }

  async function statusOf (id: string, until: (status: string) => boolean): Promise<string> {
    const service = serviceOf()
    let status = ''
    for (let attempt = 0; attempt < 60; attempt++) {
      status = (await service.swapStatus(id))?.status ?? ''
      if (until(status)) return status
      await boltz.mine(1)
      await new Promise<void>((resolve) => { setTimeout(resolve, 2000) })
    }
    return status
  }

  it.skipIf(SKIP_BOLTZ !== undefined)('pays the invoice when the exact amount is locked, and the preimage its node reveals is the payment hash\'s', async () => {
    await boltz.mine(1)
    const { lock, paymentHash } = await swapFor(100_000)
    await boltz.cli('sendtoaddress', lock.address, (lock.lock / 100_000_000).toFixed(8))
    await boltz.mine(1)
    expect(['invoice.paid', 'transaction.claim.pending', 'transaction.claimed']).toContain(await statusOf(lock.id, (status) => status.startsWith('invoice.paid') || status.startsWith('transaction.claim')))
    const preimage = await boltz.preimageOf(paymentHash)
    expect(preimage).not.toBeNull()
    expect(bytesToHex(sha256(hexToBytes(preimage ?? '')))).toBe(paymentHash)
  }, 400_000)

  it.skipIf(SKIP_BOLTZ !== undefined)('holds a lockup that is a satoshi short until the refund height, and the refund is final only then', async () => {
    await boltz.mine(1)
    const { lock } = await swapFor(100_000)
    const txid = await boltz.cli('sendtoaddress', lock.address, ((lock.lock - 1) / 100_000_000).toFixed(8))
    await boltz.mine(1)
    expect(await statusOf(lock.id, (status) => status === 'transaction.lockupFailed')).toBe('transaction.lockupFailed')
    await proveRefundHeight(boltz, lock.tree, lock.outputKey, await lockupOf(boltz, txid, lock.address))
  }, 400_000)
})
