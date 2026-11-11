// A name change with everything outside it faked: the router's calls, the light client's reads, the wallet's book and the clock. The chain
// holds one name with a registry owner, a resolver, a contenthash and the accounts the resolver lets change it, and answers as the contracts of
// the shared model of ENS do (`../../../protocols/ens/tests/ens-chain-model.test-helpers.ts`): the name is held in ENSv1, so ENSv2 reaches it through
// the mirror resolver.
import { hexToBytes } from 'viem'
import type { Address, Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { namehash } from 'viem/ens'
import { NAMES_PRINCIPAL } from '../../../broker/policy/principal.js'
import { fail } from '../../../broker/errors.js'
import { setContenthashCall } from '../../../protocols/ens/manager.js'
import { answer, ethEntries, MIRROR } from '../../../protocols/ens/tests/ens-chain-model.test-helpers.js'
import type { World } from '../../../protocols/ens/tests/ens-chain-model.test-helpers.js'
import type { ProvenRead, ProvenReadOptions } from '../../standards/builtin-providers/eth-net.js'
import { createNameChangeBook } from '../../wallet/name-change-book.js'
import type { NameChangeContext } from '../../../wallet/eth/decoders/ens-resolver.js'
import { createNameRecords } from '../name-records.js'
import type { NameRecordsDeps, SetRecordCall } from '../name-records.js'
import { NameChangeStats } from '../name-change-stats.js'

export const ME = '0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1' as Address
export const OTHER = `0x${'b2'.repeat(20)}` as Address
export const RESOLVER = `0x${'c3'.repeat(20)}` as Address
export const ZERO = `0x${'00'.repeat(20)}` as Address
export const SITE = 'site:https://site.example'
export const NAME = 'site.eth'
export const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
export const OLD_HASH: Hex = '0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f'
export const NEW_ADDRESS = `ipns://${KEY}`
export const TX_BLOCK = 120

const SET_CONTENTHASH_BY_NODE = '0x304e6ade'

export interface Chain {
  owner: Address
  resolver: Address
  contenthash: Hex | 'reverts'
  /** The accounts the resolver accepts a change from beside the owner. */
  allowed: Address[]
  /** The resolver refuses every change, the owner's too. */
  refuses: boolean
  /** Makes the calls it names fail as they are named (the function and the contract), for what a chain does not do by itself. */
  interfere?: (call: { readonly to: string, readonly fn: string }) => 'revert' | 'lookup' | 'empty' | undefined
  proven: boolean
  /** Whether the light client checked the receipt; the reads of the chain follow `proven`. */
  receiptProven: boolean
  block: number
  /** How the transaction ends once it is mined, which it is after this many waits of the call; 'never' leaves it out of every block. */
  receipt: 'success' | 'reverted' | 'never'
  minedAfterWaits: number
  /** The contenthash the resolver holds from the block that holds the transaction. */
  contenthashAfter: Hex | undefined
  /** The block a read of the newest state is answered at once the transaction is mined. */
  blockAfter: number
  readsFail: boolean
  /** Only the read of the receipt fails. */
  receiptFails: boolean
}

export async function signedChange (data: Hex, to: Address = RESOLVER, over: { chainId?: number, value?: bigint } = {}): Promise<Uint8Array> {
  const account = privateKeyToAccount(`0x${'11'.repeat(32)}`)
  return hexToBytes(await account.signTransaction({ type: 'eip1559', chainId: over.chainId ?? 1, nonce: 3, to, data, value: over.value ?? 0n, gas: 90_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }))
}

export interface Rig {
  readonly records: ReturnType<typeof createNameRecords>
  readonly chain: Chain
  readonly stats: NameChangeStats
  readonly lines: string[]
  /** Every call to the router: the principal, the code, the function, the arguments and the options. */
  readonly routed: Array<{ readonly principal: string, readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly options: Record<string, unknown> }>
  /** What the book held at each signature, and whether anything is held after it. */
  readonly held: NameChangeContext[]
  readonly book: ReturnType<typeof createNameChangeBook>
  readonly forgotten: string[]
  /** Every read of the light client, with the block a `call` asked for. */
  readonly reads: Array<{ readonly fn: string, readonly options: ProvenReadOptions, readonly block?: unknown }>
  readonly clock: { now: number }
  /** What each router call answers or throws; the default for a signature is the signed change. */
  readonly router: {
    addresses: unknown
    sign: (transaction: Record<string, unknown>) => Promise<unknown>
    send: (raw: unknown) => Promise<unknown>
  }
  readonly state: { published: readonly string[] | Error, bookMissing: boolean }
  readonly waits: number[]
  /** How each send of signed bytes ended, as the wallet's nonce door was told. */
  readonly told: Array<{ readonly address: string, readonly raw: Uint8Array, readonly outcome: string }>
  call: SetRecordCall
}

/** `world` answers in place of the default ENSv1 name, for a case the flat `Chain` cannot say: it is asked at each read, and is told whether the transaction is mined. */
export function rig (over: Partial<Chain> = {}, parts: { deadlineMs?: number, world?: (mined: boolean) => World } = {}): Rig {
  const chain: Chain = { owner: ME, resolver: RESOLVER, contenthash: OLD_HASH, allowed: [], refuses: false, proven: true, receiptProven: true, block: 100, receipt: 'success', minedAfterWaits: 1, contenthashAfter: undefined, blockAfter: TX_BLOCK + 1, readsFail: false, receiptFails: false, ...over }
  const clock = { now: 1_000_000 }
  const lines: string[] = []
  const routed: Rig['routed'] = []
  const held: NameChangeContext[] = []
  const forgotten: string[] = []
  const reads: Rig['reads'] = []
  const waits: number[] = []
  const told: Rig['told'] = []
  const book = createNameChangeBook()
  const stats = new NameChangeStats((line) => { lines.push(line) })
  const state: Rig['state'] = { published: [], bookMissing: false }
  const mined = (): boolean => chain.receipt !== 'never' && waits.length >= chain.minedAfterWaits
  const router: Rig['router'] = {
    addresses: [ME],
    sign: async (transaction) => await signedChange(`0x${Buffer.from(transaction['data'] as Uint8Array).toString('hex')}`),
    send: async () => `0x${'ab'.repeat(32)}`
  }
  const world = (): World => {
    if (parts.world !== undefined) return parts.world(mined())
    const hash = mined() && chain.contenthashAfter !== undefined ? chain.contenthashAfter : chain.contenthash === 'reverts' ? '0x' : chain.contenthash
    const zero = /^0x0+$/.test(chain.resolver)
    return {
      v1: { [NAME]: { owner: chain.owner, resolver: chain.resolver } },
      registries: ethEntries({ [NAME.split('.')[0] as string]: { resolver: MIRROR } }),
      resolvers: { [MIRROR]: { kind: 'mirror' }, ...(zero ? {} : { [chain.resolver]: { kind: 'legacy', hashes: { [NAME]: hash }, approved: chain.allowed } }) },
      interfere: ({ to, fn }) => (chain.refuses && fn === SET_CONTENTHASH_BY_NODE) || (chain.contenthash === 'reverts' && fn === 'contenthash' && to === chain.resolver) ? 'revert' : chain.interfere?.({ to, fn })
    }
  }
  const provenRead: NameRecordsDeps['provenRead'] = async (fn, args, options): Promise<ProvenRead> => {
    reads.push({ fn, options, ...(fn === 'call' ? { block: args[1] } : {}) })
    if (chain.readsFail) throw fail('unavailable', 'no provider can answer this call now')
    if (fn === 'getTransactionReceipt') {
      if (chain.receiptFails) throw fail('unavailable', 'no provider can answer this call now')
      return { value: !mined() ? null : { transactionHash: args[0], blockNumber: TX_BLOCK, status: chain.receipt === 'success' ? 1 : 0, logs: [] }, proven: chain.receiptProven, block: chain.blockAfter }
    }
    const [{ to, data, from }] = args as [{ to: string, data: Uint8Array, from?: string }]
    const block = mined() ? chain.blockAfter : chain.block
    const reply = answer(world(), { to: to as Address, data: `0x${Buffer.from(data).toString('hex')}` as Hex, ...(from === undefined ? {} : { from: from as Address }) })
    const value = reply.kind === 'data' ? { data: hexToBytes(reply.data), revert: null, offchainLookup: null } : reply.kind === 'revert' ? { data: null, revert: new Uint8Array(0), offchainLookup: null } : { data: null, revert: null, offchainLookup: new Uint8Array(1) }
    return { value, proven: chain.proven, block }
  }
  const deps: NameRecordsDeps = {
    async callInternal (principal, code, fn, args, options) {
      routed.push({ principal, code, fn, args, options: options as Record<string, unknown> })
      if (code === 'ETH_0_1' && fn === 'getAddresses') return router.addresses
      if (code === 'ETH_0_1' && fn === 'signTransaction') {
        const found = book.find(SITE, args[0])
        if (found !== undefined) held.push(found)
        return await router.sign(args[0] as Record<string, unknown>)
      }
      if (code === 'ETH_NET_0_1' && fn === 'sendRawTransaction') return await router.send(args[0])
      throw new Error(`${code}.${fn}`)
    },
    provenRead,
    forget: async (host) => { forgotten.push(host) },
    book: () => state.bookMissing ? undefined : book,
    nonces: { sent: (address, raw, outcome) => { told.push({ address, raw, outcome }) } },
    published: async () => { if (state.published instanceof Error) throw state.published; return state.published },
    stats,
    now: () => clock.now,
    wait: async (ms) => { waits.push(ms); clock.now += ms }
  }
  const call: SetRecordCall = { caller: SITE, root: SITE, origin: 'https://site.example', sender: 4, depth: 0, deadlineAt: clock.now + (parts.deadlineMs ?? 60_000), signal: new AbortController().signal }
  return { records: createNameRecords(deps), chain, stats, lines, routed, held, book, forgotten, reads, clock, router, state, waits, told, call }
}

/** The calldata a change of `name` to the contenthash `hash` signs. */
export const calldata = (hash: Hex, name = NAME): Hex => setContenthashCall(name, hash).data

export const NODE = namehash(NAME)
export { NAMES_PRINCIPAL }
