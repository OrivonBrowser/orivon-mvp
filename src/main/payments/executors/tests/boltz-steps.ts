// The steps the Boltz executor's tests take a leg through: started and sent, locked on chain, claimed by the service, due for its refund.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { expect } from 'vitest'
import { readSignedBitcoinTransaction } from '../../../../wallet/btc/btc-signed.js'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { LegError } from '../executor.js'
import type { LegState } from '../executor.js'
import { MEMPOOL_GIVE_UP_MS } from '../bitcoin-transfer.js'
import { claimOf, PREIMAGE, rig, TIMEOUT } from './boltz-rig.js'
import type { Rig } from './boltz-rig.js'

export const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

/** The swap script's output of the signed lockup. */
export function lockupVout (r: Rig, state: LegState): number {
  const made = readSignedBitcoinTransaction(hexToBytes(state.signedHex))
  return made?.outputs.findIndex((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`) ?? -1
}

/** A leg started and sent: the lockup is signed, broadcast and in the node's mempool, held as the runner would hold it. */
export async function sent (r: Rig): Promise<{ state: LegState, executor: ReturnType<Rig['executor']> }> {
  const executor = r.executor()
  const started = await executor.start(await r.confirm(), r.signal)
  const state = await executor.advance(started, r.signal)
  expect(state.phase).toBe('confirming')
  return { state, executor }
}

/** The lockup mined: the node lists it as unspent and knows its bytes. */
export function mine (r: Rig, state: LegState, depth = 1): void {
  r.w.confirmations.set(state.txid, depth)
  r.w.history = [state.txid]
  r.w.utxos = [{ txid: state.txid, index: lockupVout(r, state), sats: r.w.record.expectedAmount }]
  r.w.raws.set(state.txid, hexToBytes(state.signedHex))
}

/** Boltz claims through the claim leaf, which puts the preimage on chain. */
export function claim (r: Rig, state: LegState, preimage = PREIMAGE): string {
  const raw = claimOf(r.w, state.txid, lockupVout(r, state), preimage)
  const id = readSpendingTransaction(raw)?.txid ?? ''
  r.w.history = [state.txid, id]
  r.w.raws.set(id, raw)
  r.w.utxos = []
  return id
}

/** The lockup mined and the height reached: the leg is waiting on its refund. */
export async function due (r: Rig): Promise<{ state: LegState, executor: ReturnType<Rig['executor']> }> {
  const { state, executor } = await sent(r)
  mine(r, state)
  r.w.tip = TIMEOUT
  const pending = await executor.advance(state, r.signal)
  expect(pending.phase).toBe('refund-pending')
  return { state: pending, executor }
}

/** A lockup that was sent and is at the refund height: neither the node nor the swap address shows it. */
export async function forgotten (): Promise<{ r: Rig, state: LegState, executor: ReturnType<Rig['executor']> }> {
  const r = rig()
  const { state, executor } = await sent(r)
  r.w.confirmations.delete(state.txid)
  r.w.tip = TIMEOUT
  return { r, state, executor }
}

/** A forgotten lockup after the three days: the leg is given up and its swap is kept, to be watched. */
export async function givenUp (): Promise<{ r: Rig, state: LegState, gone: LegState, executor: ReturnType<Rig['executor']> }> {
  const { r, state, executor } = await forgotten()
  r.w.now = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0) + MEMPOOL_GIVE_UP_MS + 1
  const gone = await executor.advance(state, r.signal)
  expect(gone.phase).toBe('failed')
  return { r, state, gone, executor }
}
