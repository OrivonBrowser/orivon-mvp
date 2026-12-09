// The executor of THORChain legs: a deposit the person signs, then a wait for the destination chain to show the payout. Everything the node
// said at quote time is asked again after Pay, because vaults churn and a price lapses; the memo is the one this build writes, the
// node's own is only compared with it. A deposit is signed once, and the held bytes are what a restart sends again.

import { thorPairOf, toThorUnits, fromThorUnits } from '../../../payments/facilitators/thorchain-assets.js'
import { contractRefusal, destinationRefusal, ethereumRouter, quoteRefusal, vaultsFor } from '../../../payments/facilitators/thorchain-checks.js'
import { limitOf, swapMemo } from '../../../payments/facilitators/thorchain-memo.js'
import { THORCHAIN_ID } from '../../../payments/facilitators/thorchain.js'
import type { SwapQuoteRequest } from '../../../payments/clients/thornode.js'
import type { BtcNetwork } from '../../../wallet/btc/btc-address.js'
import { abandonBitcoin, watchSend } from './bitcoin-transfer.js'
import { adoptEthereum } from './ethereum-transfer.js'
import type { ConfirmedLeg, LegExecutor, LegState } from './executor.js'
import { createGraces, endedAs, failed, isAbsorbing, isConfirmedLeg, LegError, refuse, sendRecorded, undelivered } from './executor.js'
import { createNonceLedger } from './nonce-ledger.js'
import type { NonceLedger } from './nonce-ledger.js'
import { advanceSwap } from './thorchain-outbound.js'
import { advanceBitcoinDeposit, bitcoinDepositRefusal, startBitcoinDeposit } from './thorchain-bitcoin.js'
import { settleHold, watchGap } from './ethereum-holds.js'
import { abandonEthereumDeposit, advanceEthereumDeposit, releaseDeposit, startEthereumDeposit } from './thorchain-ethereum.js'
import type { ThorchainPorts } from './thorchain-ports.js'
import { createUnresolvedSends } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'
import { approvalNonces, DEPOSIT_VALID_MS, isThorchainState, THORCHAIN_EXECUTOR_ID } from './thorchain-state.js'
import type { SwapPayout, ThorchainState } from './thorchain-state.js'

export { DEPOSIT_VALID_MS }

export interface ThorchainExecutorDeps {
  readonly now: () => number
  /** A clock a step of the wall clock cannot move (`performance.now`): the grace after a send is measured on both. */
  readonly monotonic: () => number
  /** Whether a mainnet receipt can be proven: provisionally, that the person's first Ethereum node is on and working (`../receipts-provable.ts`). */
  readonly receiptsProvable: () => boolean
  /** The ports for the site at `origin`. */
  readonly portsFor: (origin: string) => ThorchainPorts
  /** The network Bitcoin addresses are for: `mainnet` as shipped, and a devnet's in a test. */
  readonly bitcoinNetwork?: BtcNetwork
  /** The ledger of nonces shared with the direct transfer, so a payment of either takes the next free nonce of an address and not one the other holds. */
  readonly nonces?: NonceLedger
  /** The Bitcoin sends that were tried and that no node shows, shared with the direct transfer: a new payment is built against the coins they spend. */
  readonly unresolved?: UnresolvedSends
}

/** A service that did not answer is a leg that did not start, whatever the service said. */
const asLegError = (error: unknown): LegError => error instanceof LegError ? error : new LegError('unavailable', 'a service the payment needs did not answer')

export function createThorchainExecutor (deps: ThorchainExecutorDeps): LegExecutor {
  const nonces = deps.nonces ?? createNonceLedger(deps.monotonic)
  const network = deps.bitcoinNetwork ?? 'mainnet'
  const graces = createGraces(deps.now, deps.monotonic)
  const unresolved = deps.unresolved ?? createUnresolvedSends()
  const bitcoinFor = (ports: ThorchainPorts): Parameters<typeof startBitcoinDeposit>[0] => ({ now: deps.now, graces, ports, unresolved })
  const tracked = <T extends LegState>(state: T, signal?: AbortSignal): T => {
    if (state.network === 'bitcoin') unresolved.track(state, sendRecorded(state, graces), signal)
    return state
  }
  const ethereumFor = (ports: ThorchainPorts): Parameters<typeof startEthereumDeposit>[0] => ({ now: deps.now, graces, receiptsProvable: deps.receiptsProvable, ports, nonces })

  async function begin (input: ConfirmedLeg, signal: AbortSignal): Promise<ThorchainState> {
    if (!isConfirmedLeg(input)) return refuse('a payment starts only from a route the person confirmed')
    const { leg, prepared, payer, destination } = input
    const pair = leg.facilitator === THORCHAIN_ID && leg.mechanism === 'swap' ? thorPairOf(leg.from, leg.to) : undefined
    if (pair === undefined) return refuse('not a leg of THORChain')
    const { from, to } = pair
    if (!deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
    const unusable = destinationRefusal(to, destination, network)
    if (unusable !== undefined) return refuse(`the payout cannot go there: ${unusable}`)
    const amount = toThorUnits(from, leg.input)
    if (amount <= 0n || fromThorUnits(from, amount) !== leg.input || prepared.input !== leg.input || prepared.output !== leg.output) return refuse('the amounts of the leg do not match')
    const limit = toThorUnits(to, prepared.output)
    if (limit <= 0n) return refuse('the least the swap pays out cannot be told')

    const ports = deps.portsFor(payer.origin)
    // A destination that took code since the leg was prepared is read again, for the router hands back the Ether a contract refuses.
    const held = to.kind === 'ether' ? contractRefusal(to, await ports.code(destination, signal)) : undefined
    if (held !== undefined) return refuse(`the payout cannot go there: ${held}`)
    // The vaults are read again and never kept: the one the quote named may have been retired since.
    const vaults = vaultsFor(await ports.thornode.inboundAddresses(signal), pair, network)
    if ('refusal' in vaults) return refuse(vaults.refusal)
    const { vault } = vaults
    const request: SwapQuoteRequest = { from: from.notation, to: to.notation, amount, destination }
    const quote = await ports.thornode.quote(request, signal)
    const refused = quoteRefusal(quote, { from, to, amount, destination, now: deps.now() }, vault)
    if (refused !== undefined) return refuse(refused)
    if (limitOf(quote.expectedAmountOut) < limit) return refuse('the price moved against the payment since it was confirmed')

    const memo = swapMemo(to, destination, limit)
    const payout: SwapPayout = { chain: to.chain, kind: to.kind, destination, notation: to.notation, ...(to.token === undefined ? {} : { token: to.token.contract }), minimum: prepared.output.toString() }
    if (from.chain === 'BTC') {
      const gasRate = vault.gasRate === null ? 0 : Number(vault.gasRate)
      return await startBitcoinDeposit(bitcoinFor(ports), input, { vault: vault.address, memo, amountSats: amount, gasRate }, payout, signal)
    }
    const router = ethereumRouter()
    if (prepared.target.toLowerCase() !== router.toLowerCase()) return refuse('the prepared leg does not deposit to the router the browser trusts')
    const expiration = BigInt(Math.floor(Math.min(quote.expiresAt, deps.now() + DEPOSIT_VALID_MS) / 1000))
    return await startEthereumDeposit(ethereumFor(ports), input, { router, vault: vault.address, memo, amount: leg.input, asset: from, expiration }, payout, signal)
  }

  async function step (state: LegState, ports: ThorchainPorts, signal: AbortSignal): Promise<LegState> {
    if (!isThorchainState(state)) return refuse('not a leg of THORChain')
    if (isAbsorbing(state.phase)) return state
    if (state.swap.stage === 'swapping') return await advanceSwap({ ports }, state, signal)
    if (state.network === 'ethereum') return await advanceEthereumDeposit(ethereumFor(ports), state, signal)
    const doubt = await bitcoinDepositRefusal(bitcoinFor(ports), state, signal)
    if (doubt !== undefined) {
      const ended: ThorchainState = 'stop' in doubt ? { ...(doubt.ending === undefined ? failed(state, doubt.stop) : endedAs(state, doubt.ending)), swap: state.swap } : state
      return ended
    }
    const held = await advanceBitcoinDeposit(bitcoinFor(ports), state, signal)
    if (held.phase !== 'done') return held
    const swapping: ThorchainState = { ...undelivered(held), phase: 'confirming', swap: { ...state.swap, stage: 'swapping' } }
    return swapping
  }

  return {
    id: THORCHAIN_EXECUTOR_ID,
    async start (input, signal) {
      try {
        return await begin(input, signal)
      } catch (error) {
        throw asLegError(error)
      }
    },
    async advance (state, signal) {
      try {
        const ports = deps.portsFor(state.payer)
        const next = tracked(await step(state, ports, signal), signal)
        if (isThorchainState(next)) {
          settleHold(nonces, next, deps.now(), DEPOSIT_VALID_MS)
          await watchGap({ nonces, now: deps.now, eth: ports.eth }, next, signal, approvalNonces(next))
        }
        return next
      } catch (error) {
        // A step that could not read leaves the state as it was: the runner asks again, and the bytes held are the same.
        if (error instanceof LegError && error.kind === 'refused') throw error
        if (isThorchainState(state)) settleHold(nonces, state, deps.now(), DEPOSIT_VALID_MS)
        return state
      }
    },
    async abandon (state, signal) {
      if (!isThorchainState(state)) return refuse('not a leg of THORChain')
      if (state.phase !== 'signed' || state.swap.stage !== 'deposit') return state
      const ports = deps.portsFor(state.payer)
      if (state.network === 'ethereum') {
        const ended = await abandonEthereumDeposit(ethereumFor(ports), state, signal)
        settleHold(nonces, ended ?? state, deps.now(), DEPOSIT_VALID_MS)
        return ended
      }
      const gone = await abandonBitcoin({ now: deps.now, graces, btc: ports.btc, sign: ports.sign, unresolved }, state, signal)
      return gone === undefined ? undefined : tracked({ ...gone, swap: state.swap }, signal)
    },
    adopt: (state) => {
      adoptEthereum(nonces, state)
      if (isThorchainState(state)) { settleHold(nonces, state, deps.now(), DEPOSIT_VALID_MS); tracked(state) }
    },
    release: (state, dismissed) => {
      if (!isThorchainState(state)) return
      if (state.network === 'bitcoin' && (dismissed === true || !sendRecorded(state, graces))) unresolved.forget(state.txid)
      releaseDeposit(nonces, state, graces)
    },
    async watch (state, signal) {
      if (!isThorchainState(state) || state.network !== 'bitcoin') return state
      const next: ThorchainState = { ...await watchSend({ now: deps.now, graces, btc: deps.portsFor(state.payer).btc, unresolved }, state, signal), swap: state.swap }
      return next
    }
  }
}
