// Manual mode (ERC-6860): the contract receives the path and query exactly as written, as raw calldata, and answers the page as an
// ABI `bytes`. There is no status channel, so a page that came back is a 200.

import { AbiError } from './abi.js'
import { decode } from './abi-decode.js'
import { utf8 } from './bytes.js'
import { Web3Error } from './errors.js'
import { LIMITS } from './limits.js'
import { manualMime } from './mime.js'
import { revertError, type Reader } from './reader.js'

/** The calldata of a manual-mode request: path and `?query` as written, no percent-decoding. A request with neither is `/`. */
export function manualCalldata (path: string, query: string | null): Uint8Array {
  const text = path + (query === null ? '' : `?${query}`)
  const bytes = utf8(text === '' ? '/' : text)
  if (bytes.length > LIMITS.calldataBytes) throw new Web3Error('invalid-url', { reason: 'too-long', limit: LIMITS.calldataBytes })
  return bytes
}

/** The page a manual-mode contract answered: the ABI-decoded `bytes`. An empty answer is an error: a contract with no page returns an empty `bytes`, not nothing. */
export function decodeBytesAnswer (answer: Uint8Array, step: string): Uint8Array {
  if (answer.length === 0) throw new Web3Error('bad-answer', { reason: 'empty', step })
  try {
    return decode(['bytes'], answer)[0] as Uint8Array
  } catch (error) {
    if (!(error instanceof AbiError)) throw error
    throw new Web3Error('bad-answer', { reason: 'abi', step }, error)
  }
}

/** The page and the type its extension declares ('' for none, which the caller sniffs). A revert is the contract refusing the path. */
export async function readManual (reader: Reader, address: string, path: string, query: string | null): Promise<{ body: Uint8Array, mime: string }> {
  const answer = await reader.call(address, manualCalldata(path, query))
  if (!('data' in answer)) throw revertError('call', address, answer.revert, answer.offchainLookup)
  return { body: decodeBytesAnswer(answer.data, 'call'), mime: manualMime(path) }
}
