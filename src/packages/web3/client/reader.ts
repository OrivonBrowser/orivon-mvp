// A Reader is the pinned view of the chain one piece of work uses: every call goes to one block, every failure of the node becomes
// a Web3Error, and a call still waiting when the signal aborts ends the work at once. Bounds on what goes out and what comes
// back are applied here, before anything is decoded.

import { AbiError } from './abi.js'
import { decode, decodeRevert } from './abi-decode.js'
import { toHex } from './bytes.js'
import { ChainError, type Web3Chain } from './chain.js'
import { Web3Error } from './errors.js'
import { LIMITS } from './limits.js'

export type CallAnswer =
  | { readonly data: Uint8Array }
  | { readonly revert: Uint8Array, readonly offchainLookup: boolean }

export interface Reader {
  readonly block: number
  call: (to: string, data: Uint8Array) => Promise<CallAnswer>
  hasCode: (address: string) => Promise<boolean>
}

/** `OffchainLookup(address,string[],bytes,bytes4,bytes)`, which a contract reverts with to send a client to a server it names. */
const OFFCHAIN_LOOKUP = '556f1830'
const MAX_SERVERS = 4

/** Ends with `aborted` when the signal fires first. */
export function abortable<T> (work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work
  return new Promise((resolve, reject) => {
    const onAbort = (): void => { reject(new Web3Error('aborted')) }
    if (signal.aborted) {
      // Still observed: a rejection nobody takes is reported as one the program lost.
      work.catch(() => {})
      onAbort()
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value) },
      (error: unknown) => { signal.removeEventListener('abort', onAbort); reject(error) }
    )
  })
}

/** What a failure of the node means to a read: an answer of the wrong shape, an ABI one included, is `bad-answer`, an offchain lookup `reverted`, anything else `chain-unavailable`. */
export function fromChainError (error: unknown, step = 'chain'): Web3Error {
  if (error instanceof Web3Error) return error
  if (error instanceof AbiError) return new Web3Error('bad-answer', { reason: 'abi', step }, error)
  if (error instanceof ChainError && error.reason === 'badAnswer') return new Web3Error('bad-answer', { reason: 'node', step }, error)
  if (error instanceof ChainError && error.reason === 'offchain') return new Web3Error('reverted', { step, offchainLookup: true }, error)
  return new Web3Error('chain-unavailable', { chainReason: error instanceof ChainError ? error.reason : 'unavailable', step }, error)
}

/** Runs one request to the chain under `signal`, ending as a Web3Error whatever happens. */
export async function guarded<T> (work: () => Promise<T>, signal: AbortSignal | undefined, step?: string): Promise<T> {
  if (signal?.aborted === true) throw new Web3Error('aborted')
  try {
    return await abortable(work(), signal)
  } catch (error) {
    throw fromChainError(error, step)
  }
}

/** The block a mount fixes, which must be a whole number. */
export async function pinBlock (chain: Web3Chain, signal: AbortSignal | undefined): Promise<number> {
  const block = await guarded(() => chain.block(signal === undefined ? {} : { signal }), signal, 'block')
  if (!Number.isSafeInteger(block) || block < 0) throw new Web3Error('bad-answer', { reason: 'node', step: 'block' })
  return block
}

/** The host names an `OffchainLookup` revert says it would ask: host names only, at most four, none twice. */
export function offchainServers (revert: Uint8Array): string[] {
  const hosts: string[] = []
  let urls: readonly unknown[]
  try {
    urls = decode(['address', 'string[]', 'bytes', 'bytes4', 'bytes'], revert.subarray(4))[1] as readonly unknown[]
  } catch (error) {
    if (error instanceof AbiError) return hosts
    throw error
  }
  for (const url of urls) {
    let host = ''
    try {
      const parsed = new URL(String(url).replace(/\{[^}]*\}/g, 'x'))
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') host = parsed.hostname
    } catch {
      // A url that does not parse names no host.
    }
    if (host !== '' && host.length <= 253 && !hosts.includes(host)) hosts.push(host)
    if (hosts.length === MAX_SERVERS) break
  }
  return hosts
}

/** The error of a call that reverted: where, the contract, the first bytes of the revert and, when the contract gave one, its reason, panic code or error selector. */
export function revertError (step: string, address: string, revert: Uint8Array, offchainLookup: boolean): Web3Error {
  const found = decodeRevert(revert)
  const detail = found.kind === 'reason' ? { message: found.reason.slice(0, 256) } : found.kind === 'panic' ? { panic: found.code.toString() } : found.kind === 'custom' ? { selector: found.selector } : {}
  return new Web3Error('reverted', { step, address, revert: revert.slice(0, 1024), offchainLookup, ...(offchainLookup ? { servers: offchainServers(revert) } : {}), ...detail })
}

export function openReader (chain: Web3Chain, block: number, signal?: AbortSignal): Reader {
  return {
    block,
    async call (to, data) {
      if (data.length > LIMITS.calldataBytes) throw new Web3Error('invalid-url', { reason: 'too-long', limit: LIMITS.calldataBytes })
      const result = await guarded(() => chain.call({ to, data, block, ...(signal === undefined ? {} : { signal }) }), signal, 'call')
      if ('data' in result) {
        if (result.data.length > LIMITS.returnBytes) throw new Web3Error('too-large', { what: 'return', limit: LIMITS.returnBytes })
        return { data: result.data }
      }
      if ('revert' in result) return { revert: result.revert, offchainLookup: toHex(result.revert.subarray(0, 4)) === OFFCHAIN_LOOKUP }
      throw new Web3Error('bad-answer', { reason: 'node', step: 'call' })
    },
    async hasCode (address) {
      const code = await guarded(() => chain.getCode({ address, block, ...(signal === undefined ? {} : { signal }) }), signal, 'code')
      return code.length > 0
    }
  }
}
