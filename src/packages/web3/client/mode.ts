// The resolve mode of a contract (ERC-6860, ERC-6944): what it answers to `resolveMode()`, read as exact bytes. A contract that does
// not answer, answers nothing, or answers zeros is in auto mode. Any other answer is an error, not a guess.

import { toHex, utf8 } from './bytes.js'
import { Web3Error } from './errors.js'
import type { Reader } from './reader.js'

export type Mode = 'manual' | 'auto' | '5219'

const RESOLVE_MODE = Uint8Array.of(0xdd, 0x47, 0x3f, 0xae)

/** The word right-padded with zeros to 32 bytes, as hexadecimal. */
const padded = (word: string): string => toHex(utf8(word)).padEnd(64, '0')

const MODES = new Map<string, Mode>([[padded('manual'), 'manual'], [padded('auto'), 'auto'], [padded('5219'), '5219']])

export async function resolveMode (reader: Reader, address: string): Promise<Mode> {
  if (!await reader.hasCode(address)) throw new Web3Error('no-contract', { address })
  const answer = await reader.call(address, RESOLVE_MODE)
  if (!('data' in answer)) return 'auto'
  const hex = toHex(answer.data)
  if (/^0*$/.test(hex)) return 'auto'
  const mode = MODES.get(hex)
  if (mode === undefined) throw new Web3Error('bad-answer', { reason: 'resolve-mode', step: 'mode', address, answer: hex.slice(0, 128) })
  return mode
}
