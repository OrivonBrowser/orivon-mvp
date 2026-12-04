// What `context.use` hands a page, answered from tables: for `ETH_NET_0_1_READONLY` small contracts written in the test and a Universal Resolver
// that knows the names of a table; for `NAMES_0_2_READONLY` the answers of the name services of the names a table lists, and of ENS for the
// `contentcontract` of the names of the first table. It records the codes asked and every call, so a test can say what the page read and how.
import type { CodeHandle, IntegrationCallContext, OrivonUse } from '../../../../contracts/index.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../../protocols/resolution/offchain-words.js'
import { decode } from '../../client/abi-decode.js'
import { encode, selector } from '../../client/abi.js'
import { concat, toHex } from '../../client/bytes.js'
import type { Contract } from '../../client/tests/chain.test-helpers.js'
import { UNIVERSAL_RESOLVER, dnsEncode, namehash } from '../names.js'

/** A name's records, `offchain` for a resolver that asks for an offchain lookup, `none` for a name with no resolver, `unsupported` for one that holds no such records. */
export type NameEntry = { readonly contentcontract?: string, readonly addr?: string } | 'offchain' | 'none' | 'unsupported'

/** What the name service of a namespace answers for a name: records and a default as `NAMES_0_2` answers them, or the code a call of it fails with. */
export type ServiceEntry =
  | { readonly records?: readonly { readonly type: string, readonly value: string }[], readonly ownerDefault?: { readonly type: string, readonly value: string } | null }
  | { readonly rejects: string, readonly message?: string }

export interface Seen {
  readonly fn: string
  readonly args: readonly unknown[]
}

export interface FakeEthereumOptions {
  readonly contracts?: Record<string, Contract>
  readonly names?: Record<string, NameEntry>
  readonly block?: number
  /** The answer to `getBlock('safe')`: absent means the node has no such block. */
  readonly safe?: number | null
  /** The answers of name services, by name: the way a namespace other than `eth` is served. A name of another namespace not listed is one no service answers for. */
  readonly services?: Record<string, ServiceEntry>
  /** `use` answers null for `ETH_NET_0_1_READONLY`, as for an integration the person gave no Ethereum node. */
  readonly noNode?: boolean
  /** `use` answers null for `NAMES_0_2_READONLY`, as for an integration the person gave no name lookup. */
  readonly noNames?: boolean
}

export interface FakeEthereum {
  readonly use: OrivonUse
  readonly codes: string[]
  readonly seen: Seen[]
  /** The names the Universal Resolver was asked about, once for each of its profile calls. */
  readonly names: string[]
  /** The names asked of the name services. */
  readonly lookups: string[]
}

const failing = (code: string): Error => Object.assign(new Error(code), { code })

function revertOf (signature: string, ...args: [string[], unknown[]] | []): Uint8Array {
  return concat(selector(signature), args.length === 0 ? new Uint8Array(0) : encode(args[0], args[1]))
}

function nameOf (dns: Uint8Array): string {
  const labels: string[] = []
  for (let at = 0; dns[at] !== 0 && at < dns.length;) {
    const length = dns[at] ?? 0
    labels.push(new TextDecoder().decode(dns.subarray(at + 1, at + 1 + length)))
    at += length + 1
  }
  return labels.join('.')
}

export function fakeEthereum (options: FakeEthereumOptions = {}): FakeEthereum {
  const seen: Seen[] = []
  const codes: string[] = []
  const asked: string[] = []
  const lookups: string[] = []
  const contracts = new Map(Object.entries(options.contracts ?? {}).map(([address, contract]) => [address.toLowerCase(), contract]))
  const table = options.names ?? {}
  const head = options.block ?? 1_000_000

  /** The Universal Resolver, for the two profile calls a name's records take. */
  function resolver (data: Uint8Array): Uint8Array | { revert: Uint8Array } {
    const [dns, profile] = decode(['bytes', 'bytes', 'string[]'], data.subarray(4)) as [Uint8Array, Uint8Array, string[]]
    const name = nameOf(dns)
    asked.push(name)
    const entry = table[name]
    const where = [dns]
    if (entry === undefined || entry === 'none') return { revert: revertOf('ResolverNotFound(bytes)', ['bytes'], where) }
    if (entry === 'offchain') return { revert: revertOf('OffchainLookup(address,string[],bytes,bytes4,bytes)', ['address', 'string[]', 'bytes', 'bytes4', 'bytes'], [UNIVERSAL_RESOLVER, ['https://gateway.test/{sender}.json'], new Uint8Array(0), Uint8Array.of(1, 2, 3, 4), new Uint8Array(0)]) }
    if (entry === 'unsupported') return { revert: revertOf('UnsupportedResolverProfile(bytes4)', ['bytes4'], [profile.slice(0, 4)]) }
    const node = toHex(namehash(name))
    if (toHex(profile.subarray(4, 36)) !== node) throw new Error('the profile is not for the name')
    if (toHex(profile.subarray(0, 4)) === toHex(selector('text(bytes32,string)'))) {
      const [, key] = decode(['bytes32', 'string'], profile.subarray(4))
      const value = key === 'contentcontract' ? entry.contentcontract ?? '' : ''
      return encode(['bytes', 'address'], [encode(['string'], [value]), UNIVERSAL_RESOLVER])
    }
    return encode(['bytes', 'address'], [entry.addr === undefined ? new Uint8Array(0) : encode(['address'], [entry.addr]), UNIVERSAL_RESOLVER])
  }

  const handle = {
    code: 'ETH_NET_0_1_READONLY',
    blockNumber: async () => { seen.push({ fn: 'blockNumber', args: [] }); return await Promise.resolve(head) },
    getBlock: async (...args: unknown[]) => {
      seen.push({ fn: 'getBlock', args })
      if (options.safe === undefined || options.safe === null) {
        if (options.safe === null) return await Promise.resolve(null)
        throw failing('unavailable')
      }
      return await Promise.resolve({ number: options.safe })
    },
    getCode: async (...args: unknown[]) => {
      seen.push({ fn: 'getCode', args })
      return await Promise.resolve(contracts.has(String(args[0]).toLowerCase()) ? Uint8Array.of(0x60, 0x80) : new Uint8Array(0))
    },
    call: async (...args: unknown[]) => {
      seen.push({ fn: 'call', args })
      const transaction = args[0] as { to: string, data: Uint8Array }
      const to = transaction.to.toLowerCase()
      const answer = to === UNIVERSAL_RESOLVER ? resolver(transaction.data) : await contracts.get(to)?.(transaction.data, { block: Number(args[1]), signal: undefined })
      if (answer === undefined) throw failing('unavailable')
      if (answer instanceof Uint8Array) return { data: answer, revert: null, offchainLookup: null }
      if ('data' in answer) return { data: answer.data, revert: null, offchainLookup: null }
      return toHex(answer.revert.subarray(0, 4)) === '556f1830' ? { data: null, revert: null, offchainLookup: answer.revert } : { data: null, revert: answer.revert, offchainLookup: null }
    }
  } satisfies Record<string, unknown>

  /** What a record of `contentcontract` is as a `web3` record: its address and, after a colon, the chain a label other than `eth` names. */
  const web3Value = (contentcontract: string): string => {
    const [label, address] = contentcontract.includes(':') ? contentcontract.split(':') : ['eth', contentcontract]
    return label === 'eth' ? `web3://${address ?? ''}` : `web3://${address ?? ''}:${label ?? ''}`
  }
  const provenance = { by: 'a fixture name service', proven: false }

  /** `NAMES_0_2_READONLY`: a name of the first table answers as ENS does, a name of the second as its service says, any other as no service for it. */
  const service = {
    code: 'NAMES_0_2',
    resolve: async (name: unknown) => {
      const asked = String(name)
      lookups.push(asked)
      const entry = options.services?.[asked]
      if (entry !== undefined && 'rejects' in entry) throw Object.assign(new Error(entry.message ?? entry.rejects), { code: entry.rejects })
      if (entry !== undefined) return await Promise.resolve({ ownerDefault: entry.ownerDefault ?? null, records: entry.records ?? [], provenance })
      if (!asked.endsWith('.eth')) throw failing('unavailable')
      const known = table[asked]
      if (known === 'offchain') throw Object.assign(new Error(OFFCHAIN_NOT_FOLLOWED), { code: 'unavailable' })
      const contentcontract = typeof known === 'object' ? known.contentcontract : undefined
      return await Promise.resolve({ ownerDefault: null, records: contentcontract === undefined || contentcontract === '' ? [] : [{ type: 'web3', value: web3Value(contentcontract) }], provenance })
    }
  }

  const use = (async (code: string | readonly string[]) => {
    codes.push(...(typeof code === 'string' ? [code] : code))
    if (code === 'NAMES_0_2_READONLY') return options.noNames === true ? null : service as unknown as CodeHandle
    if (options.noNode === true) return null
    return handle as unknown as CodeHandle
  }) as unknown as OrivonUse

  return { use, codes, seen, names: asked, lookups }
}

/** The context a call is handed, over a fake Ethereum, with the lines it says and a signal the test can end. */
export function contextOver (ethereum: Pick<FakeEthereum, 'use'>, signal: AbortSignal = new AbortController().signal): IntegrationCallContext & { readonly lines: string[] } {
  const lines: string[] = []
  return { depth: 1, deadlineAt: Date.now() + 30_000, signal, use: ethereum.use, progress: (detail) => { lines.push(detail) }, prove: () => {}, lines }
}
