// A Boltz that behaves, on a real Bitcoin regtest, for a route spec that needs a Lightning leg paid and no image of Boltz's backend is at
// hand. The service makes the swaps the browser rebuilds (the tree of a claim leaf and a refund leaf under the aggregate of the two keys),
// and, when it is awake and the lockup has a confirmation, pays the invoice: the preimage comes from the payee's node, which the spec plays,
// and the lockup is spent through the claim leaf with a real signature, so the chain shows the preimage the way it does on mainnet. The
// wallet's side (the refund key, and the refund signed after the person confirms) is here too. A model of the service, not the service:
// Boltz's own regtest (test/support/devnets/boltz-regtest.ts) is the check that the model is right.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { p2wpkh, SigHash, Transaction } from '@scure/btc-signer'
import { TAP_LEAF_VERSION, tapLeafHash } from '@scure/btc-signer/payment.js'
import { taprootTweakPubkey } from '@scure/btc-signer/utils.js'
import { decodeBolt11 } from '../../../payments/bolt11.js'
import { LegError } from '../../../main/payments/executors/executor.js'
import type { RigPorts as PaymentPorts } from '../../../main/payments/executors/tests/rig-nodes.js'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import { finishRefund, inspectSwapRefund, refundDigest } from '../../../wallet/btc/swap-refund.js'
import type { RegtestWallet } from '../../../../test/support/pay-route-bitcoin-support.js'
import { createBoltzClient } from '../integration/client.js'
import { claimLeafScript, refundLeafScript, swapOutput } from '../integration/lock-tree.js'

export const PAIR_HASH = 'cd'.repeat(32)
const MIN_SATS = 1_000
const MAX_SATS = 25_000_000
const FEE_PERCENT = 0.1
const MINER_FEE = 462
/** The blocks between the tip and the refund height of a swap this service makes: inside the window the browser accepts. */
export const SWAP_BLOCKS = 144
const CLAIM_FEE = 500n
const SERVICE_PRIVATE = new Uint8Array(32).fill(3)
const SERVICE_PUBLIC = secp256k1.getPublicKey(SERVICE_PRIVATE, true)
export const REFUND_PRIVATE = new Uint8Array(32).fill(9)
export const REFUND_PUBLIC = secp256k1.getPublicKey(REFUND_PRIVATE, true)

export interface MadeSwap {
  readonly id: string
  readonly address: string
  readonly expectedAmount: number
  readonly timeoutBlockHeight: number
  readonly paymentHash: string
  /** What the claim of the lockup is built from. */
  readonly claim: {
    readonly outputKey: Uint8Array
    readonly internalKey: Uint8Array
    readonly controlBlock: Uint8Array
    readonly leaf: Uint8Array
  }
  /** The transaction that claimed the lockup, once the service has made it. */
  claimId?: string
}

export interface HonestBoltz {
  /** The service's origin, `http://127.0.0.1:<port>`. */
  readonly api: string
  readonly swaps: Map<string, MadeSwap>
  /** What the service could not do, as text: a request it answered with a failure. */
  readonly errors: string[]
  /** `claims`: pays the invoice once the lockup has a block. `sleeps`: never pays, so the lockup stays until the refund height. */
  mode: 'claims' | 'sleeps'
  readonly close: () => Promise<void>
}

export interface HonestBoltzOptions {
  readonly wallet: RegtestWallet
  /** The preimages the payee's node holds, by payment hash: what paying an invoice reveals. */
  readonly preimages: ReadonlyMap<string, Uint8Array>
}

const scriptOf = (outputKey: Uint8Array): Uint8Array => Uint8Array.from([0x51, 0x20, ...outputKey])

/** The swap the service makes for `invoice` and the refund key it was sent, at `tip`. */
function makeSwap (id: string, invoiceText: string, refundKey: Uint8Array, tip: number): { body: object, made: MadeSwap } {
  const invoice = decodeBolt11(invoiceText)
  const sats = Number((invoice.amountMsat ?? 0n) / 1000n)
  const expectedAmount = sats + Math.ceil(sats / 1000) + MINER_FEE
  const timeoutBlockHeight = tip + SWAP_BLOCKS
  const claimLeaf = claimLeafScript(invoice.paymentHash, SERVICE_PUBLIC)
  const refundLeaf = refundLeafScript(refundKey, timeoutBlockHeight)
  const output = swapOutput(SERVICE_PUBLIC, refundKey, claimLeaf, refundLeaf)
  const address = encodeAddress(scriptOf(output.outputKey), 'regtest') ?? ''
  const parity = taprootTweakPubkey(output.internalKey, output.merkleRoot)[1]
  const controlBlock = Uint8Array.from([TAP_LEAF_VERSION + parity, ...output.internalKey, ...tapLeafHash(refundLeaf, TAP_LEAF_VERSION)])
  const coins = (expectedAmount / 100_000_000).toFixed(8).replace(/0+$/, '')
  return {
    body: {
      id,
      bip21: `bitcoin:${address}?amount=${coins}&label=Send%20to%20BTC%20lightning`,
      address,
      swapTree: { claimLeaf: { version: 192, output: bytesToHex(claimLeaf) }, refundLeaf: { version: 192, output: bytesToHex(refundLeaf) } },
      claimPublicKey: bytesToHex(SERVICE_PUBLIC),
      timeoutBlockHeight,
      expectedAmount
    },
    made: { id, address, expectedAmount, timeoutBlockHeight, paymentHash: bytesToHex(invoice.paymentHash), claim: { outputKey: output.outputKey, internalKey: output.internalKey, controlBlock, leaf: claimLeaf } }
  }
}

/** The transaction that spends the lockup through the claim leaf, revealing `preimage`: the signature is the service's. */
function claimTransaction (swap: MadeSwap, lockup: { txid: string, index: number, sats: number }, preimage: Uint8Array): Uint8Array {
  const { outputKey, internalKey, controlBlock, leaf } = swap.claim
  const amount = BigInt(lockup.sats)
  const tx = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })
  tx.addInput({
    txid: lockup.txid,
    index: lockup.index,
    witnessUtxo: { script: scriptOf(outputKey), amount },
    tapInternalKey: internalKey,
    tapLeafScript: [[{ version: controlBlock[0] as number, internalKey, merklePath: [controlBlock.subarray(33)] }, Uint8Array.from([...leaf, TAP_LEAF_VERSION])]]
  })
  tx.addOutput({ script: p2wpkh(SERVICE_PUBLIC).script, amount: amount - CLAIM_FEE })
  const digest = tx.preimageWitnessV1(0, [scriptOf(outputKey)], SigHash.DEFAULT, [amount], undefined, leaf, TAP_LEAF_VERSION)
  tx.updateInput(0, { finalScriptWitness: [schnorr.sign(digest, SERVICE_PRIVATE, new Uint8Array(32)), preimage, leaf, controlBlock] }, true)
  return Transaction.fromPSBT(tx.toPSBT(0), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true }).extract()
}

/** The service on loopback, speaking the three routes the Boltz node asks. */
export async function startHonestBoltz (options: HonestBoltzOptions): Promise<HonestBoltz> {
  const { esplora } = options.wallet
  const swaps = new Map<string, MadeSwap>()
  const state: HonestBoltz = { api: '', swaps, errors: [], mode: 'claims', close: async () => {} }
  const claiming = new Map<string, Promise<void>>()

  /** The service's word for a swap, after it has done what it does when it sees the chain. */
  async function wordFor (swap: MadeSwap): Promise<string> {
    if (swap.claimId !== undefined) return 'transaction.claimed'
    const coins = await esplora.utxos(swap.address)
    const lockup = coins.find((coin) => coin.sats === swap.expectedAmount)
    if (lockup === undefined) return coins.length > 0 ? 'transaction.lockupFailed' : (await esplora.tip()) >= swap.timeoutBlockHeight ? 'swap.expired' : 'swap.created'
    if (lockup.height === null) return 'transaction.mempool'
    const preimage = options.preimages.get(swap.paymentHash)
    if (state.mode === 'sleeps' || preimage === undefined) return 'transaction.confirmed'
    const pending = claiming.get(swap.id) ?? (async () => {
      swap.claimId = await esplora.broadcast(claimTransaction(swap, lockup, preimage))
    })()
    claiming.set(swap.id, pending)
    try {
      await pending
    } catch (error) {
      claiming.delete(swap.id)
      throw error
    }
    return 'transaction.claimed'
  }

  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const send = (status: number, payload: unknown): void => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload)) }
      const url = request.url ?? ''
      const body = Buffer.concat(chunks).toString('utf8')
      const answer = async (): Promise<void> => {
        if (url === '/v2/swap/submarine' && request.method === 'GET') {
          send(200, { BTC: { BTC: { hash: PAIR_HASH, rate: 1, limits: { maximal: MAX_SATS, minimal: MIN_SATS, maximalZeroConf: 0 }, fees: { percentage: FEE_PERCENT, minerFees: MINER_FEE } } } })
        } else if (url === '/v2/swap/submarine' && request.method === 'POST') {
          const asked = JSON.parse(body) as { invoice?: string, refundPublicKey?: string, pairHash?: string }
          if (asked.pairHash !== PAIR_HASH || typeof asked.invoice !== 'string' || typeof asked.refundPublicKey !== 'string') { send(400, { error: 'the swap is refused' }); return }
          const { body: swap, made } = makeSwap(`Swap${String(swaps.size + 1).padStart(6, '0')}`, asked.invoice, hexToBytes(asked.refundPublicKey), await esplora.tip())
          swaps.set(made.id, made)
          send(201, swap)
        } else if (request.method === 'GET' && /^\/v2\/swap\/[A-Za-z0-9]+$/.test(url)) {
          const swap = swaps.get(url.slice('/v2/swap/'.length))
          if (swap === undefined) send(404, { error: 'no such swap' })
          else send(200, { status: await wordFor(swap) })
        } else send(404, { error: 'not found' })
      }
      answer().catch((error: unknown) => { state.errors.push(String(error)); send(500, { error: String(error) }) })
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return Object.assign(state, {
    api: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  })
}

/** Boltz's code as the swap's page is given it, over the service at `api`. */
export function boltzCode (api: string): Record<string, (...args: any[]) => Promise<unknown>> {
  const service = createBoltzClient({ fetch: async (url, init) => await fetch(url, init as RequestInit), endpoint: api })
  return {
    pairs: async () => await service.pairs(),
    createSubmarine: async (request: Parameters<typeof service.createSubmarine>[0]) => await service.createSubmarine(request),
    swapStatus: async (id: string) => await service.swapStatus(id)
  }
}

export interface RefundsSeen {
  signed: number
  asked: number
  readonly paths: Array<string | undefined>
}

/**
 * The browser's ports over the wallet on regtest: the leg's key is the refund key, the person's fresh address is `fresh`, and the refund is signed with the
 * refund key, as the Account signs it after the person confirms. What it was asked is kept in `seen`.
 */
export function boltzPorts (wallet: RegtestWallet, fresh: { readonly address: string, readonly path: string }, seen: RefundsSeen): PaymentPorts {
  return {
    eth: {} as PaymentPorts['eth'],
    btc: {
      ...wallet.btc,
      legKey: async () => REFUND_PUBLIC,
      freshAddress: async () => { seen.asked += 1; return { ok: true as const, ...fresh } }
    },
    sign: {
      ethereum: async () => { throw new Error('an Ethereum signature is not asked for a swap') },
      bitcoin: wallet.signBitcoin,
      leafSpend: async (psbt, _index, _payer, _signal, payeePath) => {
        const read = inspectSwapRefund(psbt, REFUND_PUBLIC)
        if (!read.ok) throw new LegError('refused', `the wallet refuses this refund: ${read.reason}`)
        seen.signed += 1
        seen.paths.push(payeePath)
        const finished = finishRefund(read, schnorr.sign(refundDigest(read), REFUND_PRIVATE, new Uint8Array(32)))
        const made = Transaction.fromPSBT(finished, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
        return { raw: made.extract(), txid: made.id }
      }
    }
  }
}
