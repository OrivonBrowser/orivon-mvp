// What `context.use('ETH_NET_0_1_READONLY')` hands a page, answered from tables: small contracts written in the test, and a Universal Resolver
// that knows the names of a table. It records the codes asked and every call, so a test can say what the page read and how.
import type { CodeHandle, IntegrationCallContext, OrivonUse } from '../../contracts/index.js'
import { decode } from '../../protocols/web3/abi-decode.js'
import { encode, selector } from '../../protocols/web3/abi.js'
import { concat, toHex } from '../../protocols/web3/bytes.js'
import type { Contract } from '../../protocols/web3/tests/chain.test-helpers.js'
import { UNIVERSAL_RESOLVER, dnsEncode, namehash } from '../names.js'

/** A name's records, `offchain` for a resolver that asks for an offchain lookup, `none` for a name with no resolver, `unsupported` for one that holds no such records. */
export type NameEntry = { readonly contentcontract?: string, readonly addr?: string } | 'offchain' | 'none' | 'unsupported'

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
  /** `use` answers null, as for an integration the person gave no Ethereum node. */
  readonly noNode?: boolean
}

export interface FakeEthereum {
  readonly use: OrivonUse
  readonly codes: string[]
  readonly seen: Seen[]
  readonly names: string[]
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

  const use = (async (code: string | readonly string[]) => {
    codes.push(...(typeof code === 'string' ? [code] : code))
    if (options.noNode === true) return null
    return handle as unknown as CodeHandle
  }) as unknown as OrivonUse

  return { use, codes, seen, names: asked }
}

/** The context a call is handed, over a fake Ethereum, with the lines it says and a signal the test can end. */
export function contextOver (ethereum: Pick<FakeEthereum, 'use'>, signal: AbortSignal = new AbortController().signal): IntegrationCallContext & { readonly lines: string[] } {
  const lines: string[] = []
  return { depth: 1, deadlineAt: Date.now() + 30_000, signal, use: ethereum.use, progress: (detail) => { lines.push(detail) }, lines }
}
