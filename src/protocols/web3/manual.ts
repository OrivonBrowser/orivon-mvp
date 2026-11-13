// Manual mode (ERC-6860): the contract receives the path and query exactly as written, as raw calldata, and answers the page as an
// ABI `bytes`. There is no status channel, so a page that came back is a 200.

import { AbiError } from './abi.js'
import { decode } from './abi-decode.js'
import { utf8 } from './bytes.js'
import { Web3Error } from './errors.js'
import { describeBlobFile, isBlobRevert, readBlobFile } from './ethstorage/files.js'
import type { EthStorage } from './ethstorage/files.js'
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

/**
 * The page and the type its extension declares ('' for none, which the caller sniffs). A revert is the contract refusing the path, except the one a
 * FlatDirectory gives for a file kept in EthStorage: that file is read from EthStorage's server, each piece checked against Ethereum, when `ethstorage`
 * is given and on, and is `ethstorage-off` otherwise.
 */
export async function readManual (reader: Reader, address: string, path: string, query: string | null, files: { readonly ethstorage?: EthStorage, readonly signal?: AbortSignal } = {}): Promise<{ body: Uint8Array, mime: string }> {
  const calldata = manualCalldata(path, query)
  const answer = await reader.call(address, calldata)
  if ('data' in answer) return { body: decodeBytesAnswer(answer.data, 'call'), mime: manualMime(path) }
  const info = isBlobRevert(answer.revert) ? await describeBlobFile(reader, address, calldata) : null
  if (info === null) throw revertError('call', address, answer.revert, answer.offchainLookup)
  return { body: await readBlobFile(reader, info, files.ethstorage, files.signal), mime: manualMime(path) }
}
