// The executor of the direct transfer: sends a leg to the Ethereum or the Bitcoin half by its asset, and refuses anything that is not a
// leg the direct transfer facilitator quoted, or that did not come as a confirmed leg.

import { readDirectAsset } from '../../../payments/assets.js'
import { DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import { sameAsset } from '../../../payments/types.js'
import { abandonTransfer, adoptPlace, advanceTransfer, watchTransfer } from './chain-transfer.js'
import type { TransferDeps } from './chain-transfer.js'
import { createCoinsPort, startBitcoin } from './coins-transfer.js'
import type { BitcoinDeps } from './coins-transfer.js'
import { createNumberedPort, EXECUTOR_ID, startEthereum } from './numbered-transfer.js'
import type { EthereumDeps } from './numbered-transfer.js'
import { MAINNET_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import type { ConfirmedLeg, LegExecutor, LegState } from './executor.js'
import { createGraces, isConfirmedLeg, LegError, refuse, sendRecorded } from './executor.js'
import { adoptStep, releaseHold, settleHold, stepHeld } from './place-holds.js'
import { createPlaceLedger } from './place-ledger.js'
import type { PlaceLedger } from './place-ledger.js'
import type { PaymentPorts } from './ports.js'
import { createUnresolvedSends } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'

export type { PaymentPorts } from './ports.js'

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
  readonly nonces?: PlaceLedger
  /** The Bitcoin sends that were tried and that no node shows, which a new payment is built against; every executor that sends Bitcoin for the same coins shares one. */
  readonly unresolved?: UnresolvedSends
}

/** Whether the transaction of a leg is of a test network, whose blocks no node proves. */
export const isTestLeg = (state: LegState): boolean => state.chainId !== undefined && state.chainId !== MAINNET_CHAIN_ID

/** A service that did not answer is a leg that did not start, whatever the service said. */
const asLegError = (error: unknown): LegError => error instanceof LegError ? error : new LegError('unavailable', 'a service the payment needs did not answer')

export function createDirectTransferExecutor (deps: DirectExecutorDeps): LegExecutor {
  const nonces = deps.nonces ?? createPlaceLedger(deps.monotonic)
  const graces = createGraces(deps.now, deps.monotonic)
  const unresolved = deps.unresolved ?? createUnresolvedSends()
  const ethereumOver = ({ eth, sign }: PaymentPorts): EthereumDeps => ({ now: deps.now, testNetworks: deps.testNetworks, receiptsProvable: deps.receiptsProvable, eth, sign, nonces })
  const bitcoinOver = ({ btc, sign }: PaymentPorts): BitcoinDeps => ({ now: deps.now, graces, btc, sign, unresolved })
  const ethereumFor = (origin: string): EthereumDeps => ethereumOver(deps.portsFor(origin))
  const bitcoinFor = (origin: string): BitcoinDeps => bitcoinOver(deps.portsFor(origin))
  const senderOver = (state: LegState, ports: PaymentPorts): TransferDeps => ({
    now: deps.now, graces, places: nonces, unresolved, unproven: (leg) => isTestLeg(leg) && deps.testNetworks(),
    port: state.network === 'bitcoin' ? createCoinsPort(bitcoinOver(ports)) : createNumberedPort(ports.eth)
  })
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
    return tracked(await advanceTransfer(senderOver(state, ports), state, signal), signal)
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
    adopt: (state) => { adoptPlace(nonces, state); settleHold(nonces, state, deps.now()); if (state.executor === EXECUTOR_ID) tracked(state) },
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
      const ended = await abandonTransfer(senderOver(state, deps.portsFor(state.payer)), state, signal)
      settleHold(nonces, ended ?? state, deps.now())
      return ended === undefined ? undefined : tracked(ended, signal)
    },
    async watch (state, signal) {
      return state.executor === EXECUTOR_ID && state.network === 'bitcoin' ? await watchTransfer(senderOver(state, deps.portsFor(state.payer)), state, signal) : state
    }
  }
}
