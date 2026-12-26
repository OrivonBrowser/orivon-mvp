// The three functions of `PROTOCOL_0_1` for `web3://`, over the web3 client: `canonical` spells a name one way, `mount` fixes the contract and
// the block one page load reads, `read` answers a slice of a path. Each call is given the Ethereum reads of that call (`context.use`), so a
// read is made as the call that needs it; what a mount keeps between calls is the client's mount, held here under an id only this page can
// read back. A failure that is the contract's or the address's is a page that says so; one of Ethereum not answering is thrown, which the
// browser reads as the integration being unable to answer now.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { ByteBudget } from '../client/budget.js'
import { createWeb3Client } from '../client/client.js'
import type { Web3Client } from '../client/client.js'
import { Web3Error } from '../client/errors.js'
import type { EthStorage } from '../client/ethstorage/files.js'
import { LIMITS } from '../client/limits.js'
import type { Web3Mount } from '../client/mount.js'
import { wordsFor } from '../client/words.js'
import { chainOver } from './chain.js'
import { WEB3_SCHEME } from './declaration.js'
import { namesOver } from './names.js'

/** The mounts remembered at once, the bound the browser keeps on the ids it has been given. A mount holding nothing costs about 2 KiB, so this is a few MiB beside the byte budget. */
export const MAX_MOUNTS = 2048

/** The chain label a name's record writes for Ethereum mainnet. */
const MAINNET_CHAIN = 'eth'

/** The statuses a page may carry (`ALLOWED_STATUSES`): a failure of size is a fault of the answer. */
const failureStatus = (error: Web3Error): number => error.status === 413 || error.status === 499 ? 502 : error.status

const refuse = (message: string): Error => Object.assign(new Error(message), { code: 'invalid' })

const noReads = (): Promise<never> => Promise.reject(new Error('this call reads nothing'))

/** What spells a name needs no chain, so its client is given none. */
const offline = createWeb3Client({
  chain: { block: noReads, call: noReads, getCode: noReads },
  names: { resolve: noReads }
})

export interface RowOptions {
  /** Mints the id of a mount; the default is random. */
  readonly newMountId?: () => string
  readonly maxMounts?: number
  /** What the answers of every mount count against together; the default is one of `LIMITS.keptBytes`. */
  readonly budget?: ByteBudget
  /** How a file kept in EthStorage is read; without one, such a file answers that EthStorage files are off. */
  readonly ethstorage?: EthStorage
}

function randomId (): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The client of one call: Ethereum and the names are read through the call's own `use`, and what the person's nodes and name services are told is filed under it. */
function clientFor (context: IntegrationCallContext, budget: ByteBudget, ethstorage: EthStorage | undefined): Web3Client {
  const chain = chainOver({ use: context.use })
  return createWeb3Client({ chain, names: namesOver(chain, context.use), budget, ...(ethstorage === undefined ? {} : { ethstorage }) })
}

const text = (words: string): Uint8Array => new TextEncoder().encode(words)

export type Web3Row = {
  readonly canonical: (context: IntegrationCallContext, scheme: unknown, name: unknown) => Promise<unknown>
  readonly mount: (context: IntegrationCallContext, scheme: unknown, name: unknown, partition: unknown) => Promise<unknown>
  readonly read: (context: IntegrationCallContext, mountId: unknown, path: unknown, query: unknown, offset: unknown, length: unknown) => Promise<unknown>
}

export function createWeb3Row (options: RowOptions = {}): Web3Row {
  const newMountId = options.newMountId ?? randomId
  const maxMounts = options.maxMounts ?? MAX_MOUNTS
  const budget = options.budget ?? new ByteBudget(LIMITS.keptBytes)
  const mounts = new Map<string, Web3Mount>()

  const served = (scheme: unknown): void => {
    if (scheme !== WEB3_SCHEME) throw refuse(`not a scheme of this protocol: ${String(scheme).slice(0, 40)}`)
  }

  return {
    canonical: async (context, scheme, name) => {
      served(scheme)
      const written = String(name)
      // A name's record that a row loads is held to the one chain the browser verifies a contract's page on; a typed address is judged by the client alone.
      const chain = context.row === undefined ? undefined : /:([^:]+)$/.exec(written)?.[1]
      if (chain !== undefined && chain !== MAINNET_CHAIN) return { name: null, refusal: `this build verifies contracts on one chain only, and the record names one on ${chain.slice(0, 24)}` }
      return offline.canonical(written)
    },

    mount: async (context, scheme, name, _partition) => {
      served(scheme)
      context.progress('Asking your Ethereum nodes for the newest block')
      const mounted = await clientFor(context, budget, options.ethstorage).mount(String(name), { signal: context.signal })
      if (mounted.mount === null) return { mountId: null, identity: null, problem: mounted.problem, detail: mounted.detail }
      const mountId = newMountId()
      mounts.set(mountId, mounted.mount)
      while (mounts.size > maxMounts) {
        const [oldest] = mounts
        if (oldest === undefined) break
        oldest[1].close()
        mounts.delete(oldest[0])
      }
      return { mountId, identity: mounted.identity, problem: null, detail: null }
    },

    read: async (context, mountId, path, query, offset, length) => {
      const mount = typeof mountId === 'string' ? mounts.get(mountId) : undefined
      if (mount === undefined) throw refuse('not a mount of this protocol')
      mounts.delete(String(mountId))
      mounts.set(String(mountId), mount)
      try {
        const answer = await clientFor(context, budget, options.ethstorage).read(mount, String(path), String(query), Number(offset), Number(length), { signal: context.signal })
        return { status: answer.status, headers: answer.headers, size: answer.size, bytes: answer.bytes, end: answer.end }
      } catch (error) {
        if (!(error instanceof Web3Error) || error.code === 'aborted' || error.code === 'chain-unavailable' || error.code === 'ethstorage-unavailable') throw error
        const body = text(wordsFor(error))
        return { status: failureStatus(error), headers: [{ name: 'content-type', value: 'text/plain; charset=utf-8' }], size: body.length, bytes: body, end: true }
      }
    }
  }
}
