import { describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import { ResolutionError } from '../../resolution/records.js'
import { CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, readContenthash, readManagement, setContenthashCall } from '../manager.js'
import type { ChainCall, ChainReply } from '../manager.js'
import { ENS_REGISTRY, NAME_WRAPPER } from '../owner.js'

const registryAbi = parseAbi(['function owner(bytes32 node) view returns (address)', 'function resolver(bytes32 node) view returns (address)'])
const wrapperAbi = parseAbi(['function ownerOf(uint256 id) view returns (address)'])
const resolverAbi = parseAbi(['function contenthash(bytes32 node) view returns (bytes)', 'function setContenthash(bytes32 node, bytes hash)'])

const ME = `0x${'a1'.repeat(20)}` as Address
const OTHER = `0x${'b2'.repeat(20)}` as Address
const RESOLVER = `0x${'c3'.repeat(20)}` as Address
const ZERO = `0x${'00'.repeat(20)}` as Address
const NAME = 'site.eth'
const NODE = namehash(NAME)
const NEW_HASH: Hex = '0xe501017200'
const OLD_HASH: Hex = '0xe3010170122000000000000000000000000000000000000000000000000000000000000000'

interface Chain {
  /** What the registry names as the name's owner (the wrapper's address for a wrapped name). */
  registryOwner: Address
  wrapperOwner: Address
  resolver: Address
  contenthash: Hex | 'reverts' | 'empty'
  /** Which senders the resolver lets change the name. */
  allowed: readonly Address[]
  /** The resolver's change reverts for everybody, as one that has no such function does. */
  rejectsAll?: boolean
  proven?: boolean
  block?: number
  /** Replies that are not data, by the target they are asked of. */
  failing?: Partial<Record<'registry' | 'wrapper' | 'resolver', 'revert' | 'lookup'>>
}

const chain = (over: Partial<Chain> = {}): Chain => ({
  registryOwner: ME, wrapperOwner: ZERO, resolver: RESOLVER, contenthash: OLD_HASH, allowed: [], proven: true, block: 100, ...over
})

function fake (state: Chain): { readonly read: (call: ChainCall) => Promise<ChainReply>, readonly calls: ChainCall[] } {
  const calls: ChainCall[] = []
  const reply = (target: 'registry' | 'wrapper' | 'resolver', data: Hex): ChainReply => {
    const failing = state.failing?.[target]
    const base = { proven: state.proven ?? true, ...(state.block === undefined ? {} : { block: state.block }) }
    return failing === undefined ? { kind: 'data', data, ...base } : { kind: failing, ...base }
  }
  return {
    calls,
    async read (call) {
      calls.push(call)
      const to = call.to.toLowerCase()
      if (to === ENS_REGISTRY) {
        const { functionName, args } = decodeFunctionData({ abi: registryAbi, data: call.data })
        expect(args).toEqual([NODE])
        const result = functionName === 'owner' ? state.registryOwner : state.resolver
        return reply('registry', encodeFunctionResult({ abi: registryAbi, functionName, result }))
      }
      if (to === NAME_WRAPPER) {
        const { args } = decodeFunctionData({ abi: wrapperAbi, data: call.data })
        expect(args).toEqual([BigInt(NODE)])
        return reply('wrapper', encodeFunctionResult({ abi: wrapperAbi, functionName: 'ownerOf', result: state.wrapperOwner }))
      }
      if (to === state.resolver) {
        const { functionName } = decodeFunctionData({ abi: resolverAbi, data: call.data })
        if (functionName === 'contenthash') {
          if (state.contenthash === 'reverts') return { kind: 'revert', proven: true }
          if (state.contenthash === 'empty') return reply('resolver', '0x')
          return reply('resolver', encodeFunctionResult({ abi: resolverAbi, functionName: 'contenthash', result: state.contenthash }))
        }
        const allowed = state.rejectsAll !== true && call.from !== undefined && state.allowed.some((account) => account.toLowerCase() === call.from?.toLowerCase())
        return allowed ? reply('resolver', '0x') : { kind: 'revert', proven: true }
      }
      throw new Error(`a call to ${call.to}`)
    }
  }
}

describe('the call that sets a contenthash', () => {
  it('is setContenthash(node, hash) for the name, with the hash as given', () => {
    const { node, data } = setContenthashCall(NAME, NEW_HASH)
    expect(node).toBe(NODE)
    const decoded = decodeFunctionData({ abi: resolverAbi, data })
    expect(decoded.functionName).toBe('setContenthash')
    expect(decoded.args).toEqual([NODE, NEW_HASH])
    expect(data.slice(0, 10)).toBe('0x304e6ade')
    expect(data).toBe(`0x304e6ade${encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes' }], [NODE, NEW_HASH]).slice(2)}`)
  })
})

describe('whether an account may change where a name points', () => {
  it('may when it is the owner the registry names, and the resolver accepts the change as it', async () => {
    const { read, calls } = fake(chain({ allowed: [ME] }))
    const result = await readManagement(read, NAME, ME, NEW_HASH)
    expect(result).toEqual({ kind: 'ok', name: NAME, node: NODE, resolver: RESOLVER, owner: ME, wrapped: false, via: 'owner', previous: OLD_HASH, proven: true, block: 100 })
    const tried = calls.find((call) => call.from !== undefined)
    expect(tried).toEqual({ to: RESOLVER, from: ME, data: setContenthashCall(NAME, NEW_HASH).data })
  })

  it('may when it owns a wrapped name, the owner being the one the wrapper holds and not the wrapper', async () => {
    const result = await readManagement(fake(chain({ registryOwner: NAME_WRAPPER, wrapperOwner: ME, allowed: [ME] })).read, NAME, ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', owner: ME, wrapped: true, via: 'owner' })
  })

  it('is not a manager of a wrapped name because the wrapper is its registry owner', async () => {
    const result = await readManagement(fake(chain({ registryOwner: NAME_WRAPPER, wrapperOwner: OTHER, allowed: [] })).read, NAME, NAME_WRAPPER, NEW_HASH)
    expect(result).toEqual({ kind: 'not-manager', owner: OTHER })
  })

  it('may as a manager the owner approved, when the resolver accepts the change from it', async () => {
    const result = await readManagement(fake(chain({ registryOwner: OTHER, allowed: [ME] })).read, NAME, ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', owner: OTHER, via: 'approved' })
  })

  it('may as a manager approved on a wrapped name', async () => {
    const result = await readManagement(fake(chain({ registryOwner: NAME_WRAPPER, wrapperOwner: OTHER, allowed: [ME] })).read, NAME, ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', owner: OTHER, wrapped: true, via: 'approved' })
  })

  it('is not a manager when the resolver refuses the change from it, and names the owner', async () => {
    const result = await readManagement(fake(chain({ registryOwner: OTHER, allowed: [] })).read, NAME, ME, NEW_HASH)
    expect(result).toEqual({ kind: 'not-manager', owner: OTHER })
  })

  it('is not a manager when only another account is approved', async () => {
    const result = await readManagement(fake(chain({ registryOwner: OTHER, allowed: [OTHER] })).read, NAME, ME, NEW_HASH)
    expect(result).toEqual({ kind: 'not-manager', owner: OTHER })
  })

  it('compares addresses without regard to case', async () => {
    const result = await readManagement(fake(chain({ registryOwner: ME, allowed: [ME] })).read, NAME, ME.toUpperCase().replace('0X', '0x') as Address, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', via: 'owner' })
  })

  it('is not a manager of a name nobody owns, even where a resolver would take the change from anyone', async () => {
    const result = await readManagement(fake(chain({ registryOwner: ZERO, allowed: [ME] })).read, NAME, ME, NEW_HASH)
    expect(result).toEqual({ kind: 'not-manager', owner: ZERO })
  })

  it('is not a manager of a wrapped name the wrapper holds for nobody, on the same terms', async () => {
    const result = await readManagement(fake(chain({ registryOwner: NAME_WRAPPER, wrapperOwner: ZERO, allowed: [ME] })).read, NAME, ME, NEW_HASH)
    expect(result).toEqual({ kind: 'not-manager', owner: ZERO })
  })

  it('has no resolver to change when the owner is the account and the name names none', async () => {
    const result = await readManagement(fake(chain({ resolver: ZERO })).read, NAME, ME, NEW_HASH)
    expect(result).toEqual({ kind: 'no-resolver' })
  })

  it('says not-manager, and not that the name lacks a resolver, to an account that does not own it', async () => {
    const result = await readManagement(fake(chain({ registryOwner: OTHER, resolver: ZERO })).read, NAME, ME, NEW_HASH)
    expect(result).toEqual({ kind: 'not-manager', owner: OTHER })
  })

  it('is not judged when the owner is the account and its resolver rejects the change, with the words', async () => {
    const result = await readManagement(fake(chain({ rejectsAll: true, allowed: [ME] })).read, NAME, ME, NEW_HASH)
    expect(result).toEqual({ kind: 'unjudged', words: CANNOT_JUDGE_RESOLVER })
  })

  it('is not judged when the resolver does not give the contenthash it holds, because the sheet could not show what is replaced', async () => {
    for (const contenthash of ['reverts', 'empty'] as const) {
      const result = await readManagement(fake(chain({ allowed: [ME], contenthash })).read, NAME, ME, NEW_HASH)
      expect(result).toEqual({ kind: 'unjudged', words: CANNOT_READ_RESOLVER })
    }
  })

  it('reads an empty contenthash as no value, which is a name that points nowhere yet', async () => {
    const result = await readManagement(fake(chain({ allowed: [ME], contenthash: '0x' })).read, NAME, ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', previous: '0x' })
  })

  it('is not judged when the registry or the wrapper does not answer with data', async () => {
    for (const failing of [{ registry: 'revert' }, { registry: 'lookup' }] as const) {
      expect(await readManagement(fake(chain({ failing })).read, NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_READ_OWNER })
    }
    const wrapped = chain({ registryOwner: NAME_WRAPPER, wrapperOwner: ME, failing: { wrapper: 'revert' } })
    expect(await readManagement(fake(wrapped).read, NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_READ_OWNER })
  })

  it('is not judged when the resolver answers a lookup to somewhere else for its contenthash', async () => {
    const result = await readManagement(fake(chain({ allowed: [ME], failing: { resolver: 'lookup' } })).read, NAME, ME, NEW_HASH)
    expect(result.kind).toBe('unjudged')
  })

  it('says it was proven only when every read was, at the oldest block among them', async () => {
    const unproven = await readManagement(fake(chain({ allowed: [ME], proven: false, block: 7 })).read, NAME, ME, NEW_HASH)
    expect(unproven).toMatchObject({ kind: 'ok', proven: false, block: 7 })
    const mixed = fake(chain({ allowed: [ME] }))
    let n = 0
    const result = await readManagement(async (call) => ({ ...(await mixed.read(call)), proven: n++ !== 2, block: 100 - n }), NAME, ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', proven: false })
    expect(result.kind === 'ok' ? result.block : 0).toBe(100 - n)
  })

  it('refuses a name that is not a .eth name before any read', async () => {
    const { read, calls } = fake(chain())
    for (const name of ['example.com', 'Site.eth', '.eth', 'a b.eth']) {
      await expect(readManagement(read, name, ME, NEW_HASH)).rejects.toBeInstanceOf(ResolutionError)
    }
    expect(calls).toEqual([])
  })

  it('lets a read that could not be made through, so the caller can say the chain was out of reach', async () => {
    await expect(readManagement(async () => { throw new Error('no node') }, NAME, ME, NEW_HASH)).rejects.toThrow('no node')
  })
})

describe('the contenthash a name has now', () => {
  it('is what its resolver holds, with where it was read', async () => {
    expect(await readContenthash(fake(chain()).read, NAME)).toEqual({ resolver: RESOLVER, hash: OLD_HASH, proven: true, block: 100 })
  })

  it('is none for a name with no resolver, and none for a resolver that does not answer', async () => {
    expect(await readContenthash(fake(chain({ resolver: ZERO })).read, NAME)).toMatchObject({ resolver: null, hash: null })
    expect(await readContenthash(fake(chain({ contenthash: 'reverts' })).read, NAME)).toMatchObject({ resolver: RESOLVER, hash: null })
  })
})
