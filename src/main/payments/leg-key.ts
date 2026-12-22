// The key of the person's Account made for one leg: a random index, and the public key the Account holds there. The index is stored
// with the leg and nowhere else, so there is no counter and no file of its own, and the page that asked for a key sees the key and
// never the index.

import { randomInt } from 'node:crypto'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { LegKey } from '../../payments/facilitator.js'
import type { Payer } from './executors/executor.js'
import { LegError } from './executors/executor.js'
import type { PortsFor } from './executors/ports.js'

/** Indexes are under this: a hardened level of the derivation path holds them. */
const INDEXES = 2 ** 31
/** A compressed public key in hex. */
export const LEG_PUBLIC_KEY = /^0[23][0-9a-f]{64}$/

export interface LegKeyDeps {
  readonly portsFor: PortsFor
  /** The name of the main Bitcoin Account, kept with the key so that a later step can say which Account to make main. */
  readonly accountName?: () => Promise<string | undefined>
  /** A random index; `randomInt` when left out. */
  readonly index?: () => number
}

async function keyAt (portsFor: PortsFor, index: number, payer: Payer, signal: AbortSignal): Promise<string> {
  let key: Uint8Array
  try {
    key = await portsFor(payer.origin).btc.legKey(index, payer, signal)
  } catch (error) {
    throw error instanceof LegError ? error : new LegError('unavailable', 'the wallet could not give the key of this payment')
  }
  const hex = bytesToHex(key)
  if (!LEG_PUBLIC_KEY.test(hex)) throw new LegError('unavailable', 'the wallet gave no key that can be used')
  return hex
}

export const createTakeLegKey = (deps: LegKeyDeps) => async (origin: string, signal: AbortSignal): Promise<LegKey> => {
  const index = deps.index?.() ?? randomInt(INDEXES)
  const publicKey = await keyAt(deps.portsFor, index, { origin }, signal)
  const account = await deps.accountName?.().catch(() => undefined)
  return { index, publicKey, ...(account === undefined ? {} : { account }) }
}

/** Whether the Account that is main now holds the leg's key. Nothing is signed, and nothing is deposited, when it does not. */
export async function holdsLegKey (portsFor: PortsFor, key: LegKey, payer: Payer, signal: AbortSignal): Promise<boolean> {
  return await keyAt(portsFor, key.index, payer, signal) === key.publicKey
}
