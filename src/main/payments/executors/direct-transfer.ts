// The executor of the direct transfer: sends a leg to the Ethereum or the Bitcoin half by its asset, and refuses anything that is not a
// leg the direct transfer facilitator quoted, or that did not come as a confirmed leg.

import { readDirectAsset } from '../../../payments/assets.js'
import { DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import { sameAsset } from '../../../payments/types.js'
import { abandonBitcoin, advanceBitcoin, startBitcoin, watchSend } from './bitcoin-transfer.js'
import type { BitcoinDeps } from './bitcoin-transfer.js'
import { abandonEthereum, adoptEthereum, advanceEthereum, EXECUTOR_ID, startEthereum } from './ethereum-transfer.js'
import type { EthereumDeps } from './ethereum-transfer.js'
import type { ConfirmedLeg, LegExecutor, LegState } from './executor.js'
import { createGraces, isConfirmedLeg, LegError, refuse, sendRecorded } from './executor.js'
import { adoptStep, releaseHold, settleHold, stepHeld } from './ethereum-holds.js'
import { createNonceLedger } from './nonce-ledger.js'
import type { NonceLedger } from './nonce-ledger.js'
import type { BtcPort, EthPort, SignPort } from './ports.js'
import { createUnresolvedSends } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'

/** What an executor reaches the world through for one paying site: every read it makes is made on that site's behalf. */
export interface PaymentPorts {
  readonly eth: EthPort
  readonly btc: BtcPort
  readonly sign: SignPort
}

export interface DirectExecutorDeps {
  readonly now: () => number
  /** A clock a step of the wall clock cannot move (`performance.now`): the grace after a send is measured on both. */
  readonly monotonic: () => number
  readonly testNetworks: () => boolean
  /** Whether a mainnet receipt can be proven: provisionally, that the person's first Ethereum node is on and working (`../receipts-provable.ts`). */
  readonly receiptsProvable: () => boolean
  /** The ports for the site at `origin`. */
  readonly portsFor: (origin: string) => PaymentPorts
  /** The ledger of nonces the person's addresses are signed with; every executor that signs for the same addresses shares one. */
  readonly nonces?: NonceLedger
  /** The Bitcoin sends that were tried and that no node shows, which a new payment is built against; every executor that sends Bitcoin for the same coins shares one. */
  readonly unresolved?: UnresolvedSends
}

/** A service that did not answer is a leg that did not start, whatever the service said. */
const asLegError = (error: unknown): LegError => error instanceof LegError ? error : new LegError('unavailable', 'a service the payment needs did not answer')

export function createDirectTransferExecutor (deps: DirectExecutorDeps): LegExecutor {
  const nonces = deps.nonces ?? createNonceLedger(deps.monotonic)
  const graces = createGraces(deps.now, deps.monotonic)
  const unresolved = deps.unresolved ?? createUnresolvedSends()
  const ethereumOver = ({ eth, sign }: PaymentPorts): EthereumDeps => ({ now: deps.now, graces, testNetworks: deps.testNetworks, receiptsProvable: deps.receiptsProvable, eth, sign, nonces })
  const bitcoinOver = ({ btc, sign }: PaymentPorts): BitcoinDeps => ({ now: deps.now, graces, btc, sign, unresolved })
  const ethereumFor = (origin: string): EthereumDeps => ethereumOver(deps.portsFor(origin))
  const bitcoinFor = (origin: string): BitcoinDeps => bitcoinOver(deps.portsFor(origin))
  const tracked = <T extends LegState>(state: T, signal?: AbortSignal): T => {
    if (state.network === 'bitcoin') unresolved.track(state, sendRecorded(state, graces), signal)
    return state
  }

  async function begin (input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
    if (!isConfirmedLeg(input)) return refuse('a payment starts only from a route the person confirmed')
    const { leg } = input
    if (leg.facilitator !== DIRECT_TRANSFER_ID || leg.mechanism !== 'transfer' || !sameAsset(leg.from, leg.to)) return refuse('not a leg of the direct transfer')
    const asset = readDirectAsset(leg.from)
    if (asset === undefined) return refuse('not an asset the direct transfer moves')
    const origin = input.payer.origin
    return asset.kind === 'bitcoin' ? await startBitcoin(bitcoinFor(origin), input, signal) : await startEthereum(ethereumFor(origin), input, asset, signal)
  }

  async function step (state: LegState, ports: PaymentPorts, signal: AbortSignal): Promise<LegState> {
    if (state.executor !== EXECUTOR_ID) return refuse('not a leg of the direct transfer')
    return state.network === 'bitcoin' ? tracked(await advanceBitcoin(bitcoinOver(ports), state, signal), signal) : await advanceEthereum(ethereumOver(ports), state, signal)
  }

  return {
    id: EXECUTOR_ID,
    async start (input, signal) {
      try {
        return await begin(input, signal)
      } catch (error) {
        throw asLegError(error)
      }
    },
    async advance (state, signal) {
      const ports = deps.portsFor(state.payer)
      return await stepHeld({ nonces, now: deps.now, eth: ports.eth }, state, async () => await step(state, ports, signal), signal)
    },
    adopt: (state) => { adoptEthereum(nonces, state); settleHold(nonces, state, deps.now()); if (state.executor === EXECUTOR_ID) tracked(state) },
    // Chain and ledger only: it also takes up an earlier transaction of a leg whose own executor is gone (`tellExecutors`).
    adoptStep: (step, payer) => { adoptStep(nonces, ethereumFor(payer).eth, graces, step) },
    // A Bitcoin send that may have reached the network keeps holding its coins unless the person dismissed it: any other letting go is the runner's, and the send may still be mined.
    release: (state, dismissed) => {
      if (state.executor !== EXECUTOR_ID) return
      if (state.network !== 'bitcoin') releaseHold(nonces, state, graces)
      else if (dismissed === true || !sendRecorded(state, graces)) unresolved.forget(state.txid)
    },
    async abandon (state, signal) {
      if (state.executor !== EXECUTOR_ID) return undefined
      if (state.network === 'bitcoin') {
        const gone = await abandonBitcoin(bitcoinFor(state.payer), state, signal)
        return gone === undefined ? undefined : tracked(gone, signal)
      }
      const ended = await abandonEthereum(ethereumFor(state.payer), state, signal)
      settleHold(nonces, ended ?? state, deps.now())
      return ended
    },
    async watch (state, signal) {
      return state.executor === EXECUTOR_ID && state.network === 'bitcoin' ? await watchSend(bitcoinFor(state.payer), state, signal) : state
    }
  }
}
