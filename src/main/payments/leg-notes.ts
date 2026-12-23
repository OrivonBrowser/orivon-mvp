// The members of a stored leg that carry what a payment needs after its signature: the coins it spends, the facilitator's note, the leg's key, the deposit's
// terms and a later step. Each is read against the shape that is written, and a member of any other shape makes the record unreadable,
// so that it is kept as it is and never acted on without it.

import { readText } from '../../payments/check-quote.js'
import type { LegKey, PreparedDeposit, PreparedLeg } from '../../payments/facilitator.js'
import type { LegState } from './executors/executor.js'
import { LEG_PUBLIC_KEY } from './leg-key.js'

type Json = Record<string, unknown>

const KEEP = /^[\x20-\x7e]{0,2048}$/
const ADDRESS = /^[A-Za-z0-9._:-]{1,128}$/
const PATH = /^m(?:\/\d{1,10}'?){1,6}$/
const HEX = /^(?:[0-9a-f]{2}){1,200000}$/
const TXID = /^[0-9a-f]{64}$/
/** The name a Crypto gives a coin a transaction spends, and the most of them one spends. */
const COIN = /^[\x21-\x7e]{1,256}$/
const MAX_COINS = 256

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const natural = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
const matches = (value: unknown, shape: RegExp): value is string => typeof value === 'string' && shape.test(value)
/** Plain text of at most `max` characters, as it was checked when the facilitator said it. */
const text = (value: unknown, max: number): value is string => readText(value, max) !== undefined

function readKey (value: unknown): LegKey | undefined {
  if (!isObject(value)) return undefined
  const { index, publicKey, account } = value
  if (!natural(index, 2 ** 31 - 1) || !matches(publicKey, LEG_PUBLIC_KEY) || (account !== undefined && !text(account, 256))) return undefined
  return { index, publicKey, ...(account === undefined ? {} : { account }) }
}

function readDeposit (value: unknown): PreparedDeposit | undefined {
  if (!isObject(value)) return undefined
  const { to, memo, feeRate, sendBy } = value
  if (!matches(to, ADDRESS) || (memo !== undefined && !text(memo, 80)) || (feeRate !== undefined && !natural(feeRate, 500)) || (sendBy !== undefined && !natural(sendBy))) return undefined
  return { to, ...(memo === undefined ? {} : { memo }), ...(feeRate === undefined ? {} : { feeRate }), ...(sendBy === undefined ? {} : { sendBy }) }
}

/** The members of a prepared leg beyond its amounts, or undefined when one is not the shape that is written. */
export function readPreparedNotes (value: Json): Pick<PreparedLeg, 'deposit' | 'keep' | 'key'> | undefined {
  const { keep } = value
  const deposit = value['deposit'] === undefined ? undefined : readDeposit(value['deposit'])
  const key = value['key'] === undefined ? undefined : readKey(value['key'])
  if ((value['deposit'] !== undefined && deposit === undefined) || (value['key'] !== undefined && key === undefined) || (keep !== undefined && !matches(keep, KEEP))) return undefined
  return { ...(deposit === undefined ? {} : { deposit }), ...(keep === undefined ? {} : { keep }), ...(key === undefined ? {} : { key }) }
}

export type HeldNotes = Pick<LegState, 'spends' | 'keep' | 'key' | 'sendBy' | 'depositMined' | 'words' | 'payTo' | 'step'>

/** The same for the executor's state. */
export function readHeldNotes (value: Json): HeldNotes | undefined {
  const { spends, keep, sendBy, depositMined, words, payTo, step } = value
  if (spends !== undefined && !(Array.isArray(spends) && spends.length > 0 && spends.length <= MAX_COINS && spends.every((coin) => matches(coin, COIN)))) return undefined
  const key = value['key'] === undefined ? undefined : readKey(value['key'])
  if ((value['key'] !== undefined && key === undefined) || (keep !== undefined && !matches(keep, KEEP))) return undefined
  if ((sendBy !== undefined && !natural(sendBy)) || (words !== undefined && !text(words, 160))) return undefined
  if (depositMined !== undefined && !(isObject(depositMined) && natural(depositMined['block']) && natural(depositMined['at']))) return undefined
  if (payTo !== undefined && !(isObject(payTo) && matches(payTo['address'], ADDRESS) && matches(payTo['path'], PATH))) return undefined
  if (step !== undefined && !(isObject(step) && matches(step['hex'], HEX) && matches(step['txid'], TXID) && (step['ends'] === 'returned' || step['ends'] === 'sent'))) return undefined
  const mined = depositMined as HeldNotes['depositMined']
  const to = payTo as HeldNotes['payTo']
  const later = step as HeldNotes['step']
  return {
    ...(spends === undefined ? {} : { spends: [...spends as string[]] }),
    ...(keep === undefined ? {} : { keep }),
    ...(key === undefined ? {} : { key }),
    ...(sendBy === undefined ? {} : { sendBy }),
    ...(mined === undefined ? {} : { depositMined: { block: mined.block, at: mined.at } }),
    ...(words === undefined ? {} : { words }),
    ...(to === undefined ? {} : { payTo: { address: to.address, path: to.path } }),
    ...(later === undefined ? {} : { step: { hex: later.hex, txid: later.txid, ends: later.ends } })
  }
}
