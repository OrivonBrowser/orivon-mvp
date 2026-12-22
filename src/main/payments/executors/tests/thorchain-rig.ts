// Fakes for a THORChain leg: the ports of the rig for a direct transfer, a THORNode in memory, a wallet that builds a deposit with a memo,
// and the two destination chains, which show only the transactions a test puts there.
import { hexToBytes } from '@noble/hashes/utils.js'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { secp256k1 } from '@noble/curves/secp256k1'
import { checkQuotedLeg } from '../../../../payments/check-quote.js'
import type { DepositStatus, OutTx } from '../../../../payments/clients/thornode.js'
import { createThorchainFacilitator } from '../../../../payments/facilitators/thorchain.js'
import type { LegRequest } from '../../../../payments/types.js'
import { createNode, deps, LIMITS, ROUTER } from '../../../../payments/facilitators/tests/thorchain-support.js'
import type { Node } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { dataScriptOf } from '../../../../wallet/btc/btc-build.js'
import { readPsbt, viewInputsForFee, viewOutputs } from '../../../../wallet/btc/psbt-inspect.js'
import { buildPsbt, funding } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import { depositLog, transferFailedLog, transferOutLog } from '../../../../wallet/eth/thorchain-calls.js'
import type { ConfirmedLeg, Payer } from '../executor.js'
import { confirmedLeg, LegError } from '../executor.js'
import type { EthReceipt } from '../ports.js'
import { PortError } from '../ports.js'
import type { NonceLedger } from '../nonce-ledger.js'
import { createThorchainExecutor } from '../thorchain.js'
import type { BitcoinTransaction, DepositOutput, ThorchainPorts } from '../thorchain-ports.js'
import type { ThorchainState } from '../thorchain-state.js'
import type { UnresolvedSends } from '../unresolved-sends.js'
import { BTC_ADDRESS, BTC_FUNDS, btcWorld, ETH_ADDRESS, ethWorld, NOW, PAYER } from './rig.js'

export { NOW }

const key = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const own = p2wpkh(secp256k1.getPublicKey(key, true))
/** The id of the one coin the person holds: the funding transaction `buildPsbt` makes for its first input. */
export const COIN_TXID = funding([{ script: own.script, amount: BTC_FUNDS }], 1).txid

export interface Chain {
  /** What THORNode says of the deposit. */
  status: DepositStatus | null
  /** The Bitcoin transactions the destination chain shows, by id. */
  bitcoin: Map<string, BitcoinTransaction>
  /** The outputs the wallet was asked to build, in order. */
  asked: DepositOutput[][]
  /** The fee rate each of those builds was asked for. */
  rates: number[]
  /** Changes the outputs the wallet builds, to stand for a wallet that misbehaves. */
  tamper: (outputs: { script: Uint8Array, amount: bigint }[]) => { script: Uint8Array, amount: bigint }[]
  statusFor: string[]
  /** The code the Ethereum chain shows at an address (lower case); an address with none is an account. */
  code: Map<string, Uint8Array>
  /** The addresses whose code was read, in order. */
  codeReads: string[]
  /** Makes the read of an address's code fail, as a node that does not answer. */
  codeFails: boolean
}

export const status = (outTxs: OutTx[] = []): DepositStatus => ({ inboundObserved: true, inboundFinalised: true, swapPending: false, swapFinalised: true, outboundSigned: true, plannedOutTxs: [], outTxs })

export const out = (chain: string, id: string, kind: OutTx['kind'] = 'out'): OutTx => ({ id: id.toUpperCase(), chain, toAddress: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', asset: chain === 'BTC' ? 'BTC.BTC' : 'ETH.ETH', amount: 1n, kind })

export function thorRig () {
  const node: Node = createNode()
  const eth = ethWorld()
  const btc = btcWorld()
  btc.world.coins = [{ txid: COIN_TXID, index: 0, sats: Number(BTC_FUNDS), address: BTC_ADDRESS }]
  const chain: Chain = { status: null, bitcoin: new Map(), asked: [], rates: [], tamper: (outputs) => outputs, statusFor: [], code: new Map(), codeReads: [], codeFails: false }
  const settings = { receiptsProvable: true }
  /** The time the executors read; a test moves it to let a quote or a deposit lapse. */
  const clock = { now: NOW, skew: 0 }
  const ports: ThorchainPorts = {
    eth: eth.port,
    btc: btc.port,
    sign: {
      ...eth.sign,
      leafSpend: btc.sign.leafSpend,
      // A finished transaction with data outputs: the shared rig's signer refuses a script it does not know.
      async bitcoin (psbt) {
        btc.world.signs += 1
        if (btc.world.declines) throw new LegError('declined', 'the person closed the sheet')
        const read = readPsbt(psbt)
        const tx = new Transaction({ allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
        const views = read === null ? [] : viewInputsForFee(read)
        const spent = btc.world.signInputs(views.map((view) => view.outpoint))
        for (const [at, outpoint] of (views.length === 0 ? [`${COIN_TXID}:0`] : spent).entries()) tx.addInput({ txid: outpoint.split(':')[0] ?? COIN_TXID, index: Number(outpoint.split(':')[1] ?? 0), witnessUtxo: { script: own.script, amount: views[at]?.amount ?? views[0]?.amount ?? BTC_FUNDS } })
        for (const output of btc.world.tamperOutputs(read === null ? [] : viewOutputs(read).map((view) => ({ script: view.script, amount: view.amount })))) tx.addOutput({ script: output.script, amount: output.amount })
        tx.sign(key)
        tx.finalize()
        return tx.extract()
      }
    },
    thornode: {
      quote: async (request) => await node.reads.quote(request),
      inboundAddresses: async () => await node.reads.inboundAddresses(),
      depositStatus: async (hash) => { chain.statusFor.push(hash); return chain.status }
    },
    async buildDeposit (outputs, rate, coins) {
      chain.asked.push([...outputs])
      chain.rates.push(rate)
      const wanted = outputs.map((output) => 'data' in output
        ? { script: dataScriptOf(hexToBytes(output.data)), amount: 0n }
        : { script: decodeAddress(output.address)?.script ?? new Uint8Array(), amount: BigInt(output.amountSats) })
      const paid = wanted.reduce((sum, output) => sum + output.amount, 0n)
      const [coin] = btc.world.pick(coins, paid)
      const funds = coin === undefined ? BTC_FUNDS : BigInt(coin.sats)
      const built = buildPsbt([{ script: own.script, amount: funds, proof: true }], chain.tamper([...wanted, { script: own.script, amount: funds - paid - btc.world.feeSats }]), { salt: coin === undefined ? 1 : btc.world.salts.get(coin.txid) ?? 1 })
      return { psbt: built.bytes, changeAddress: btc.world.changeAddress }
    },
    bitcoinTransaction: async (txid) => chain.bitcoin.get(txid) ?? null,
    async code (address) {
      chain.codeReads.push(address)
      if (chain.codeFails) throw new PortError('unavailable')
      return chain.code.get(address.toLowerCase()) ?? new Uint8Array()
    }
  }
  const facilitator = createThorchainFacilitator(deps(node, { thornode: node.reads, code: async (address, stop) => await ports.code(address, stop ?? new AbortController().signal), ethereumFees: async () => eth.world.fees, bitcoinFeeRate: async () => btc.world.rate }))
  const executor = (nonces?: NonceLedger, unresolved?: UnresolvedSends): ReturnType<typeof createThorchainExecutor> => createThorchainExecutor({ now: () => clock.now, monotonic: () => clock.now - clock.skew, receiptsProvable: () => settings.receiptsProvable, portsFor: () => ports, ...(nonces === undefined ? {} : { nonces }), ...(unresolved === undefined ? {} : { unresolved }) })
  return {
    node, eth, btc, chain, settings, clock, ports, facilitator, executor, signal: new AbortController().signal,
    async confirm (request: LegRequest, destination: string, payer: Payer = PAYER): Promise<ConfirmedLeg> {
      const [quoted] = await facilitator.quote(request)
      const checked = checkQuotedLeg(quoted, request, facilitator, NOW, LIMITS)
      if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
      const prepared = await facilitator.prepare(checked.leg, { destination, refund: { kind: 'address', address: request.from.code === 'BTC_0_1' ? BTC_ADDRESS : ETH_ADDRESS } })
      return confirmedLeg({ leg: checked.leg, prepared, destination, payer })
    }
  }
}

/** A payout of the router, as its receipt shows it. */
export function routerReceipt (txid: string, logs: readonly { address: string, topics: readonly string[], data: Uint8Array }[], status: number | null = 1): EthReceipt {
  return { transactionHash: txid, status, blockNumber: 100, logs }
}

export const payoutLog = (router: string, over: Partial<Parameters<typeof transferOutLog>[0]> = {}): { address: string, topics: readonly string[], data: Uint8Array } =>
  ({ address: router, ...transferOutLog({ vault: '0x4444444444444444444444444444444444444444', to: '0x2222222222222222222222222222222222222222', asset: null, amount: 10n ** 18n, memo: 'OUT:0', ...over }) })

/** A bounced payout of the router, as a router that writes it shows it. */
export const failedLog = (router: string, over: Partial<Parameters<typeof transferFailedLog>[0]> = {}): { address: string, topics: readonly string[], data: Uint8Array } =>
  ({ address: router, ...transferFailedLog({ vault: '0x4444444444444444444444444444444444444444', to: '0x2222222222222222222222222222222222222222', asset: null, amount: 10n ** 18n, memo: 'OUT:0', ...over }) })

export const takenLog = (router: string, over: Partial<Parameters<typeof depositLog>[0]> = {}): { address: string, topics: readonly string[], data: Uint8Array } =>
  ({ address: router, ...depositLog({ vault: '0x4444444444444444444444444444444444444444', asset: null, amount: 1n, memo: '=:BTC.BTC:x', ...over }) })

/** A leg driven to the point where its deposit is in and only the payout is waited for. */
export async function deposited (r: ReturnType<typeof thorRig>, request: LegRequest, destination: string): Promise<{ readonly state: ThorchainState, readonly executor: ReturnType<typeof r.executor> }> {
  const executor = r.executor()
  const state = await executor.start(await r.confirm(request, destination), r.signal) as ThorchainState
  if (state.network === 'bitcoin') {
    r.btc.world.confirmations.set(state.txid, 1)
  } else {
    const taken = state.swap.deposit
    if (taken === undefined) throw new Error('an Ethereum deposit that names no deposit')
    r.eth.world.receipts.set(state.txid, { receipt: routerReceipt(state.txid, [takenLog(ROUTER, { vault: taken.vault, asset: taken.asset, amount: BigInt(taken.amount) })]), verified: true })
  }
  const next = await executor.advance(state, r.signal) as ThorchainState
  if (next.swap.stage !== 'swapping') throw new Error(`the deposit did not go in: ${next.phase} ${next.failure ?? ''}`)
  return { state: next, executor }
}

/** The id THORChain writes in the memo of what it sends for this deposit. */
export const memoIdOf = (state: ThorchainState): string => state.txid.replace(/^0x/, '').toUpperCase()
