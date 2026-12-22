// The members a payment in progress holds for a leg an installed facilitator runs: its own note, the key made for the leg, the deposit it takes and what a later step
// signed. The file is untrusted, so each is checked against the shape this version writes. Nothing here performs I/O.
import { readText } from '../../payments/check-quote.js'
import type { LegKey, PreparedDeposit } from '../../payments/facilitator.js'
import type { LegState } from './executors/executor.js'

const HEX = /^(?:[0-9a-f]{2})+$/
const TXID = /^(?:0x)?[0-9a-f]{64}$/
const ADDRESS = /^[A-Za-z0-9._:-]{1,128}$/
const MAX_SIGNED_HEX = 400_000

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const natural = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max

/** A facilitator's own note about a leg, and the words it says of what the leg waits for. */
export const KEEP = /^[\x20-\x7e]{0,2048}$/
const PUBLIC_KEY = /^[0-9a-f]{66}$/
const MAX_WORDS = 160
const MAX_MEMO = 80
const MAX_ACCOUNT = 128
const MAX_PATH = 64

export function readKey (value: unknown): LegKey | undefined {
  if (!isObject(value)) return undefined
  const { index, publicKey, account } = value
  if (!natural(index, 0x7fffffff) || typeof publicKey !== 'string' || !PUBLIC_KEY.test(publicKey) || (account !== undefined && !readText(account, MAX_ACCOUNT))) return undefined
  return { index, publicKey, ...(account === undefined ? {} : { account: account as string }) }
}

export function readDeposit (value: unknown): PreparedDeposit | undefined {
  if (!isObject(value)) return undefined
  const { to, memo, feeRate, sendBy } = value
  if (typeof to !== 'string' || !ADDRESS.test(to) || (memo !== undefined && readText(memo, MAX_MEMO) === undefined)) return undefined
  if ((feeRate !== undefined && !natural(feeRate, 500)) || (sendBy !== undefined && !natural(sendBy))) return undefined
  return { to, ...(memo === undefined ? {} : { memo: memo as string }), ...(feeRate === undefined ? {} : { feeRate: feeRate as number }), ...(sendBy === undefined ? {} : { sendBy: sendBy as number }) }
}

/** The members a facilitator's leg is held with beyond its signature, or undefined when one is not a shape this version writes. */
export function readFacilitatorState (value: Record<string, unknown>): Partial<LegState> | undefined {
  const { keep, key, sendBy, depositMined, words, payTo, step } = value
  const read: { -readonly [K in keyof LegState]?: LegState[K] } = {}
  if (keep !== undefined) {
    if (typeof keep !== 'string' || !KEEP.test(keep)) return undefined
    read.keep = keep
  }
  if (key !== undefined) {
    const legKey = readKey(key)
    if (legKey === undefined) return undefined
    read.key = legKey
  }
  if (sendBy !== undefined) {
    if (!natural(sendBy)) return undefined
    read.sendBy = sendBy
  }
  if (depositMined !== undefined) {
    if (!isObject(depositMined) || !natural(depositMined['block']) || !natural(depositMined['at'])) return undefined
    read.depositMined = { block: depositMined['block'], at: depositMined['at'] }
  }
  if (words !== undefined) {
    if (readText(words, MAX_WORDS) === undefined) return undefined
    read.words = words as string
  }
  if (payTo !== undefined) {
    if (!isObject(payTo) || typeof payTo['address'] !== 'string' || !ADDRESS.test(payTo['address']) || typeof payTo['path'] !== 'string' || !readText(payTo['path'], MAX_PATH)) return undefined
    read.payTo = { address: payTo['address'], path: payTo['path'] }
  }
  if (step !== undefined) {
    if (!isObject(step)) return undefined
    const { hex, txid, ends } = step
    if (typeof hex !== 'string' || hex.length > MAX_SIGNED_HEX || !HEX.test(hex) || typeof txid !== 'string' || !TXID.test(txid) || (ends !== 'returned' && ends !== 'sent')) return undefined
    read.step = { hex, txid, ends }
  }
  return read
}
