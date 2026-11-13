// The web3:// client, as the three operations a protocol row answers: `canonical` (the one spelling of a name), `mount` (what one
// page load reads: a contract, a block, a mode) and `read` (a slice of what a path and query come to). Everything Ethereum is
// asked of the `Web3Chain` and the one name lookup of the host is asked of the `Web3Names` it is handed.

import type { Answer } from './answer.js'
import { ByteBudget } from './budget.js'
import { canonicalHost } from './canonical.js'
import type { Web3Chain } from './chain.js'
import { Web3Error } from './errors.js'
import type { EthStorage } from './ethstorage/files.js'
import type { Header } from './headers.js'
import { LIMITS } from './limits.js'
import { Web3Mount } from './mount.js'
import { resolveMode } from './mode.js'
import { resolveContentName, type Contract, type Web3Names } from './names.js'
import { abortable, openReader, pinBlock } from './reader.js'
import { buildAnswer, checkRequest } from './read.js'
import { sharedChain, sharedEthStorage } from './shared-work.js'
import { problemOf, wordsFor, type MountProblem } from './words.js'

export interface CallOptions {
  /** Stops waiting for the call. Work shared with other reads of the mount goes on for them, and for a grace period for none, sending nothing while no read waits for it. */
  readonly signal?: AbortSignal
}

/** `PROTOCOL_0_1`'s `canonical` answer: the name, or the words it was refused in. */
export type Canonical =
  | { readonly name: string, readonly refusal: null }
  | { readonly name: null, readonly refusal: string }

export type Mounted =
  | { readonly mount: Web3Mount, readonly identity: string, readonly problem: null, readonly detail: null }
  | { readonly mount: null, readonly identity: null, readonly problem: MountProblem, readonly detail: string }

export interface ReadResult {
  readonly status: number
  readonly headers: readonly Header[]
  /** The whole body's length, null while it is not known: a body in chunks has none. */
  readonly size: number | null
  readonly bytes: Uint8Array
  /** The bytes reach the end of the body. */
  readonly end: boolean
}

export interface Web3Client {
  canonical: (written: string) => Canonical
  mount: (name: string, options?: CallOptions) => Promise<Mounted>
  /** Rejects with a `Web3Error`; `wordsFor` and `problemOf` word and class it. */
  read: (mount: Web3Mount, path: string, query: string, offset: number, length: number, options?: CallOptions) => Promise<ReadResult>
}

function checkSlice (offset: number, length: number): void {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError('offset must be a whole number of bytes from 0')
  if (!Number.isSafeInteger(length) || length < 0 || length > LIMITS.readBytes) throw new RangeError(`length must be a whole number of bytes from 0 to ${LIMITS.readBytes}`)
}

export function createWeb3Client (deps: {
  readonly chain: Web3Chain
  readonly names: Web3Names
  readonly ethstorage?: EthStorage
  /** What every mount of this client keeps counts against it; by default one of `LIMITS.keptBytes` for this client alone. */
  readonly budget?: ByteBudget
  /** Milliseconds work whose last reader left is kept for a read that comes after; `LIMITS.workGraceMs` by default. */
  readonly graceMs?: number
}): Web3Client {
  const { chain, names, ethstorage } = deps
  const budget = deps.budget ?? new ByteBudget(LIMITS.keptBytes)

  async function mountContract (name: string, signal: AbortSignal | undefined): Promise<Web3Mount> {
    const host = canonicalHost(name)
    const block = await pinBlock(chain, signal)
    const contract: Contract = host.hostKind === 'address'
      ? { kind: 'ethereum', address: host.host, via: 'address' }
      : await resolveContentName(names, host.host, block, signal)
    const mode = await resolveMode(openReader(chain, block, signal), contract.address)
    return new Web3Mount(contract.address, block, mode, host.hostKind === 'name' ? host.host : null, budget, deps.graceMs)
  }

  return {
    canonical (written) {
      try {
        return { name: canonicalHost(written).host, refusal: null }
      } catch (error) {
        if (!(error instanceof Web3Error)) throw error
        return { name: null, refusal: wordsFor(error) }
      }
    },

    async mount (name, options = {}) {
      try {
        const mount = await mountContract(name, options.signal)
        return { mount, identity: mount.identity, problem: null, detail: null }
      } catch (error) {
        if (!(error instanceof Web3Error)) throw error
        return { mount: null, identity: null, problem: problemOf(error), detail: wordsFor(error) }
      }
    },

    async read (mount, path, query, offset, length, options = {}) {
      checkSlice(offset, length)
      checkRequest(path, query)
      const call = options.signal === undefined ? mount.signal : AbortSignal.any([options.signal, mount.signal])
      const key = `${path.length}|${path}|${query}`
      const answer: Answer = await mount.answers.get(key, call, (work, turns) => buildAnswer(sharedChain(work, turns), mount, path, query === '' ? null : query, work, ethstorage === undefined ? undefined : sharedEthStorage(ethstorage, turns)), chain)
      const slicing = answer.slice(offset, length, { chain, signal: call })
      const measured = (): void => { mount.answers.measure(key) }
      void slicing.then(measured, measured)
      const { bytes, end } = await abortable(slicing, call)
      return { status: answer.status, headers: answer.headers, size: answer.size, bytes, end }
    }
  }
}
