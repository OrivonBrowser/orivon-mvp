// What a receipt must show for a payout a facilitator names to count for one leg. A busy payee is paid by the same contracts for other
// payers all day, so a Transfer of the output token to the destination proves nothing about whose deposit it answers: the payout counts
// only when it carries the id of the person's own deposit, as a third-party facilitator ties a payout to the deposit it pays for. Pure.

import { bytesToHex } from '@noble/hashes/utils.js'
import { TRANSFER_TOPIC } from '../../../wallet/eth/eth-token-calls.js'
import type { EthLog } from './ports.js'

const WORD = /^0x[0-9a-fA-F]{64}$/
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The Transfer events of `token` to `to` in the logs, by their position; with `senders`, only those sent by one of them. */
export function transfersTo (logs: readonly EthLog[], token: string, to: string, senders?: readonly string[]): ReadonlyArray<{ readonly at: number, readonly amount: bigint }> {
  const found: Array<{ readonly at: number, readonly amount: bigint }> = []
  for (const [at, log] of logs.entries()) {
    if (log.removed === true || !sameAddress(log.address, token) || log.topics.length !== 3 || log.data.length !== 32) continue
    const [topic, sender, recipient] = log.topics
    if (topic?.toLowerCase() !== TRANSFER_TOPIC || recipient === undefined || !WORD.test(recipient)) continue
    if (recipient.slice(2, 26) !== '0'.repeat(24) || !sameAddress(`0x${recipient.slice(26)}`, to)) continue
    if (senders !== undefined) {
      if (sender === undefined || !WORD.test(sender) || sender.slice(2, 26) !== '0'.repeat(24) || !senders.some((named) => sameAddress(named, `0x${sender.slice(26)}`))) continue
    }
    found.push({ at, amount: BigInt(`0x${bytesToHex(log.data)}`) })
  }
  return found
}

/** Whether `needle` appears whole among the bytes of `haystack`. */
export function containsBytes (haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false
  for (let at = 0; at <= haystack.length - needle.length; at++) {
    if (needle.every((byte, offset) => haystack[at + offset] === byte)) return true
  }
  return false
}

/**
 * Whether a log written by one of the contracts the quote named carries `deposit`, the id of the person's transaction, whole in a topic or
 * in its data. The output token's own events and any other contract's are not the facilitator's word.
 */
export function logsCarry (logs: readonly EthLog[], emitters: readonly string[], deposit: Uint8Array): boolean {
  const topic = `0x${bytesToHex(deposit)}`
  return logs.some((log) => log.removed !== true && emitters.some((named) => sameAddress(named, log.address)) &&
    (log.topics.some((candidate) => candidate.toLowerCase() === topic) || containsBytes(log.data, deposit)))
}
