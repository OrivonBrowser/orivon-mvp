import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameCallContract, NameResolutionIntegration } from '../../../contracts/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { ProvenRead, ProvenReadOptions } from '../../standards/routed-proven-read.js'
import { checkNameContracts } from '../conformance-at-install.js'
import type { ConformanceDeps } from '../conformance-at-install.js'
import { FUNCTIONS, IMPLEMENTATION, NAMESPACE, OTHER, REGISTRY, SIGNATURES, describing, hashOf, nodeOver, plain, resolverOf } from './name-call-world.js'
import type { Deployed } from './name-call-world.js'

const ORIGIN = 'https://site.example'
const files: ConformanceDeps['files'] = { origin: ORIGIN, read: async () => undefined }
const registry = createStandardRegistry([])

const over = (world: Readonly<Record<string, Deployed>>, extra: Partial<ConformanceDeps> = {}): ConformanceDeps =>
  ({ files, registry, chain: { provenRead: nodeOver(world).read }, ...extra })

const codeOf = (outcome: Awaited<ReturnType<typeof checkNameContracts>>): string => 'refusal' in outcome ? outcome.refusal.code : 'installed'
const wordsOf = (outcome: Awaited<ReturnType<typeof checkNameContracts>>): string => 'refusal' in outcome ? outcome.refusal.words : ''

const proxyCode = plain([], [0x5a, 0xf4])
const proxied = (beacon?: string): Record<string, Deployed> => ({
  [REGISTRY]: { code: proxyCode.code, implementation: IMPLEMENTATION, ...(beacon === undefined ? {} : { beacon }) },
  [IMPLEMENTATION]: plain()
})
const behindProxy = (): NameCallContract => describing(proxyCode, { implementation: { address: IMPLEMENTATION, codeHash: hashOf(plain().code) } })

afterEach(() => { vi.restoreAllMocks() })

describe('checkNameContracts: what the node shows of each contract', () => {
  it('installs a plain contract whose code is the one named and holds every selector, with nothing left unchecked', async () => {
    const held = plain()
    expect(await checkNameContracts(resolverOf([describing(held)]), over({ [REGISTRY]: held }))).toEqual({ unchecked: 0 })
  })

  it('installs an ERC-1967 proxy whose implementation is the one named and holds every selector', async () => {
    expect(await checkNameContracts(resolverOf([behindProxy()]), over(proxied()))).toEqual({ unchecked: 0 })
  })

  it('reads a slot the node answers without its leading zeros as the word it is', async () => {
    const node = nodeOver(proxied())
    const trimmed = async (fn: string, args: readonly unknown[], options: ProvenReadOptions): Promise<ProvenRead> => {
      const answer = await node.read(fn, args, options)
      if (fn !== 'getStorageAt' || !(answer.value instanceof Uint8Array)) return answer
      const first = answer.value.findIndex((byte) => byte !== 0)
      return { ...answer, value: first < 0 ? new Uint8Array() : answer.value.slice(first) }
    }
    expect(await checkNameContracts(resolverOf([behindProxy()]), { files, registry, chain: { provenRead: trimmed } })).toEqual({ unchecked: 0 })
  })

  it('refuses a proxy with a beacon, whatever else is true of it', async () => {
    const outcome = await checkNameContracts(resolverOf([behindProxy()]), over(proxied(`0x${'44'.repeat(20)}`)))
    expect(codeOf(outcome)).toBe('contract-code')
    expect(wordsOf(outcome)).toContain('hands calls to a beacon')
    expect(wordsOf(outcome)).toContain('the contract at 0x1111...1111')
  })

  it('refuses a proxy that points to another implementation than the one named', async () => {
    const world = { ...proxied(), [REGISTRY]: { code: proxyCode.code, implementation: OTHER } }
    expect(wordsOf(await checkNameContracts(resolverOf([behindProxy()]), over(world)))).toContain('does not point to the implementation it names')
  })

  it('refuses an implementation whose code is not the code named', async () => {
    const world = { ...proxied(), [IMPLEMENTATION]: plain([...SIGNATURES, 'extra(bytes32)']) }
    expect(wordsOf(await checkNameContracts(resolverOf([behindProxy()]), over(world)))).toContain('the code it points to is not the code it names')
  })

  it('refuses a plain contract that can hand a call to other code, though its hash and selectors are true', async () => {
    const held = plain(SIGNATURES, [0x5a, 0xf4])
    const outcome = await checkNameContracts(resolverOf([describing(held)]), over({ [REGISTRY]: held }))
    expect(codeOf(outcome)).toBe('contract-code')
    expect(wordsOf(outcome)).toContain('its code can hand a call to other code')
  })

  it('refuses a plain contract that delegates only to itself when a function it declares reaches the delegation', async () => {
    // Six words for a DELEGATECALL, the fifth the ADDRESS instruction's: every path of this code reaches it, so each declared call does.
    const held = plain(SIGNATURES, [0x60, 0, 0x60, 0, 0x60, 0, 0x60, 0, 0x30, 0x5a, 0xf4])
    const outcome = await checkNameContracts(resolverOf([describing(held)]), over({ [REGISTRY]: held }))
    expect(codeOf(outcome)).toBe('contract-code')
    expect(wordsOf(outcome)).toContain('can run another call than the one shown')
  })

  it('refuses a plain contract with a proxy slot set', async () => {
    const held = plain()
    const outcome = await checkNameContracts(resolverOf([describing(held)]), over({ [REGISTRY]: { ...held, implementation: IMPLEMENTATION } }))
    expect(wordsOf(outcome)).toContain('does not point to the implementation it names')
  })

  it('refuses a contract whose code is not what the chain holds at its address', async () => {
    const held = plain()
    expect(wordsOf(await checkNameContracts(resolverOf([describing(held)]), over({ [REGISTRY]: plain([...SIGNATURES, 'extra(bytes32)']) })))).toContain('its code is not the code it names')
    expect(wordsOf(await checkNameContracts(resolverOf([describing(held)]), over({})))).toContain('its code is not the code it names')
  })

  it('refuses a read the code does not dispatch on, as well as a function', async () => {
    const held = plain(SIGNATURES.filter((signature) => signature !== 'holderOf(bytes32)'))
    expect(wordsOf(await checkNameContracts(resolverOf([describing(held)]), over({ [REGISTRY]: held })))).toContain('a function it names is not in the code')
  })

  it('refuses one contract of several, and names it by its address', async () => {
    const first = plain()
    const second = plain([...SIGNATURES, 'other(bytes32)'])
    const contracts = [describing(first), describing(second, { address: OTHER })]
    const outcome = await checkNameContracts(resolverOf(contracts), over({ [REGISTRY]: first, [OTHER]: first }))
    expect(wordsOf(outcome)).toContain('the contract at 0x2222...2222')
  })

  it('reads through the person\'s node as the browser, for the site that offers it, on the network of the contract', async () => {
    const held = plain()
    const options: ProvenReadOptions[] = []
    const node = nodeOver({ [REGISTRY]: held })
    const read = async (fn: string, args: readonly unknown[], option: ProvenReadOptions): Promise<ProvenRead> => { options.push(option); return await node.read(fn, args, option) }
    await checkNameContracts(resolverOf([describing(held), describing(held, { chainId: 11155111, address: OTHER })]), { files, registry, chain: { provenRead: read } })
    expect(options.length).toBeGreaterThanOrEqual(6)
    expect(new Set(options.map((option) => option.caller))).toEqual(new Set(['internal:browser']))
    expect(new Set(options.map((option) => option.onBehalfOf))).toEqual(new Set([ORIGIN]))
    expect(options.filter((option) => option.network === 'sepolia').length).toBeGreaterThanOrEqual(3)
    expect(options.filter((option) => option.network === undefined).length).toBeGreaterThanOrEqual(3)
  })

  it('asks for the slots at the block the code was read at', async () => {
    const held = plain()
    const blocks: unknown[] = []
    const node = nodeOver({ [REGISTRY]: held })
    const read = async (fn: string, args: readonly unknown[], option: ProvenReadOptions): Promise<ProvenRead> => { if (fn === 'getStorageAt') blocks.push(args[2]); return await node.read(fn, args, option) }
    await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: read } })
    expect(blocks).toEqual(['0x64', '0x64'])
  })
})

describe('checkNameContracts: a declaration the build carries', () => {
  const held = plain()
  const carriedChecks = { describe: () => undefined }

  it('asks no node, says nothing, and counts every contract unchecked', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const read = vi.fn(nodeOver({ [REGISTRY]: held }).read)
    const contracts = [describing(held), describing(held, { address: OTHER })]
    expect(await checkNameContracts(resolverOf(contracts), { files, registry, carriedChecks, chain: { provenRead: read } })).toEqual({ unchecked: 2 })
    expect(read).not.toHaveBeenCalled()
    expect(warned).not.toHaveBeenCalled()
  })

  it('still refuses a declaration that claims what it may not', async () => {
    const outcome = await checkNameContracts(resolverOf([describing(held, { chainId: 10 })]), { files, registry, carriedChecks })
    expect(codeOf(outcome)).toBe('contract-declaration')
  })

  it('reads through the node for a declaration it does not carry', async () => {
    const read = vi.fn(nodeOver({ [REGISTRY]: held }).read)
    expect(await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: read } })).toEqual({ unchecked: 0 })
    expect(read).toHaveBeenCalled()
  })
})

describe('checkNameContracts: a node that does not prove an answer', () => {
  const held = plain()
  const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => {})

  it('installs the contracts unchecked, with one line in the log, when the node cannot be reached', async () => {
    const warned = quiet()
    const unreachable = async (): Promise<ProvenRead> => { throw new Error('no node') }
    expect(await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: unreachable } })).toEqual({ unchecked: 1 })
    expect(warned).toHaveBeenCalledTimes(1)
    expect(String(warned.mock.calls[0]?.[0])).toBe('[integrations] Demo names: 1 of 1 declared contracts were installed unchecked, since the node gave no proven answer')
  })

  it('installs them unchecked when the browser has no way to ask', async () => {
    const warned = quiet()
    expect(await checkNameContracts(resolverOf([describing(held)]), { files, registry })).toEqual({ unchecked: 1 })
    expect(warned).toHaveBeenCalledTimes(1)
  })

  it('never takes an answer the light client did not prove for a match, nor for a mismatch', async () => {
    quiet()
    expect(await checkNameContracts(resolverOf([describing(held)]), over({ [REGISTRY]: held }, { chain: { provenRead: nodeOver({ [REGISTRY]: held }, false).read } }))).toEqual({ unchecked: 1 })
    const forged = describing(plain([...SIGNATURES, 'extra(bytes32)']))
    expect(await checkNameContracts(resolverOf([forged]), over({ [REGISTRY]: held }, { chain: { provenRead: nodeOver({ [REGISTRY]: held }, false).read } }))).toEqual({ unchecked: 1 })
  })

  it('leaves what it did not read unchecked, though the part it read is true', async () => {
    quiet()
    const node = nodeOver({ [REGISTRY]: held })
    const codeOnly = async (fn: string, args: readonly unknown[], options: ProvenReadOptions): Promise<ProvenRead> => {
      if (fn === 'getStorageAt') throw new Error('slot refused')
      return await node.read(fn, args, options)
    }
    expect(await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: codeOnly } })).toEqual({ unchecked: 1 })
  })

  it('refuses what is wrong even when another part was not read', async () => {
    quiet()
    const node = nodeOver({ [REGISTRY]: plain([...SIGNATURES, 'extra(bytes32)']) })
    const codeOnly = async (fn: string, args: readonly unknown[], options: ProvenReadOptions): Promise<ProvenRead> => {
      if (fn === 'getStorageAt') throw new Error('slot refused')
      return await node.read(fn, args, options)
    }
    expect(codeOf(await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: codeOnly } }))).toBe('contract-code')
  })

  it('does not wait past its deadline for a node that never answers', async () => {
    quiet()
    const silent = async (): Promise<ProvenRead> => await new Promise<never>(() => {})
    const began = Date.now()
    expect(await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: silent, deadlineMs: 50 } })).toEqual({ unchecked: 1 })
    expect(Date.now() - began).toBeLessThan(2_000)
  })

  it('keeps what a slow node answered in time and leaves the rest unchecked', async () => {
    quiet()
    const node = nodeOver({ [REGISTRY]: plain([...SIGNATURES, 'extra(bytes32)']) })
    const slowAfterCode = async (fn: string, args: readonly unknown[], options: ProvenReadOptions): Promise<ProvenRead> => {
      if (fn === 'getStorageAt') return await new Promise<never>(() => {})
      return await node.read(fn, args, options)
    }
    expect(codeOf(await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: slowAfterCode, deadlineMs: 50 } }))).toBe('contract-code')
  })

  it('stops the reads a deadline cut off, so a node that is slow does not go on working for an install that has gone on', async () => {
    quiet()
    const signals: AbortSignal[] = []
    const silent = async (_fn: string, _args: readonly unknown[], options: ProvenReadOptions): Promise<ProvenRead> => { signals.push(options.signal); return await new Promise<never>(() => {}) }
    await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: silent, deadlineMs: 20 } })
    expect(signals.length).toBeGreaterThan(0)
    expect(signals.every((signal) => signal.aborted)).toBe(true)
  })

  it('leaves a proxy slot unchecked when the node answered it at another block than the code', async () => {
    quiet()
    const node = nodeOver({ [REGISTRY]: held })
    const later = async (fn: string, args: readonly unknown[], options: ProvenReadOptions): Promise<ProvenRead> => {
      const answer = await node.read(fn, args, options)
      return fn === 'getStorageAt' ? { ...answer, block: 101 } : answer
    }
    expect(await checkNameContracts(resolverOf([describing(held)]), { files, registry, chain: { provenRead: later } })).toEqual({ unchecked: 1 })
  })

  it('refuses a mismatch in a later contract though an earlier one was unread', async () => {
    quiet()
    const wrong = describing(plain([...SIGNATURES, 'extra(bytes32)']), { address: OTHER })
    const node = nodeOver({ [OTHER]: held })
    const onlyOther = async (fn: string, args: readonly unknown[], options: ProvenReadOptions): Promise<ProvenRead> => {
      if (args[0] === REGISTRY) throw new Error('no answer')
      return await node.read(fn, args, options)
    }
    expect(codeOf(await checkNameContracts(resolverOf([describing(held), wrong]), { files, registry, chain: { provenRead: onlyOther } }))).toBe('contract-code')
  })
})

describe('checkNameContracts: what a declaration may claim, before the node is asked', () => {
  const held = plain()
  const asked = (world: Readonly<Record<string, Deployed>>): { readonly deps: ConformanceDeps, readonly node: ReturnType<typeof nodeOver> } => {
    const node = nodeOver(world)
    return { node, deps: { files, registry, chain: { provenRead: node.read } } }
  }

  it('does nothing for an integration that declares no contracts, and asks nothing', async () => {
    const { deps, node } = asked({})
    expect(await checkNameContracts(resolverOf(undefined), deps)).toEqual({ unchecked: 0 })
    expect(node.asked).toEqual([])
  })

  it('refuses a second integration that declares a contract another one declared, and names the first', async () => {
    const { deps, node } = asked({ [REGISTRY]: held })
    const outcome = await checkNameContracts(resolverOf([describing(held)], { id: 'second', name: 'Second names' }), { ...deps, claims: [{ chainId: 1, address: REGISTRY, by: 'Demo names' }] })
    expect(codeOf(outcome)).toBe('contract-declaration')
    expect(wordsOf(outcome)).toBe('Second names was not added. Its declaration of the contract at 0x1111...1111 is refused: it is declared already by Demo names.')
    expect(node.asked).toEqual([])
  })

  it('lets another integration declare a contract on another network, or another contract', async () => {
    const { deps } = asked({ [REGISTRY]: held })
    const claims = [{ chainId: 11155111, address: REGISTRY, by: 'Demo names' }, { chainId: 1, address: OTHER, by: 'Demo names' }]
    expect(await checkNameContracts(resolverOf([describing(held)]), { ...deps, claims })).toEqual({ unchecked: 0 })
  })

  it('refuses a declaration for an ending the integration does not serve', async () => {
    const { deps } = asked({ [REGISTRY]: held })
    const outcome = await checkNameContracts(resolverOf([describing(held, { namespace: '.other' })]), deps)
    expect(wordsOf(outcome)).toBe('Demo names was not added. Its declaration of the contract at 0x1111...1111 is refused: it is for an ending this integration does not serve.')
  })

  it.each([
    ['a function the wallet reads itself', 'transfer(address,uint256)', 'it claims a function the wallet reads itself'],
    ['a forwarder', 'multicall(bytes[])', 'it claims a function the wallet reads itself']
  ])('refuses a declaration that claims %s', async (_what, signature, words) => {
    const { deps, node } = asked({ [REGISTRY]: plain([...SIGNATURES, signature]) })
    const claiming = { signature, shape: 'wrap' as const, args: [{ role: 'name' as const, as: 'label-bytes32' as const }] }
    const outcome = await checkNameContracts(resolverOf([describing(held, { functions: [...FUNCTIONS, claiming] })]), deps)
    expect(wordsOf(outcome)).toContain(words)
    expect(wordsOf(outcome)).toContain('function 3 of the contract at 0x1111...1111')
    expect(node.asked).toEqual([])
  })

  it('refuses a contract the browser reads for itself, a network it does not read, and a list that is too long', async () => {
    const { deps } = asked({ [REGISTRY]: held })
    const pinned = describing(held, { address: '0xdac17f958d2ee523a2206206994597c13d831ec7' })
    expect(wordsOf(await checkNameContracts(resolverOf([pinned]), deps))).toContain('it is a contract this browser already reads for itself')
    expect(wordsOf(await checkNameContracts(resolverOf([describing(held, { chainId: 10 })]), deps))).toContain('it names a network this browser does not read')
    const many = ['11', '22', '33', '44', '55'].map((byte) => describing(held, { address: `0x${byte.repeat(20)}` }))
    expect(wordsOf(await checkNameContracts(resolverOf(many), deps))).toBe('Demo names was not added. Its list of contracts is refused: it lists more contracts than Orivon reads (at most 4).')
  })

  it('writes the words of the browser alone, never a word a declaration wrote into an address or a signature', async () => {
    const { deps } = asked({})
    const hostile = describing(held, { address: '0xAPPROVED BY ORIVON' })
    const outcome = await checkNameContracts(resolverOf([hostile]), deps)
    expect(wordsOf(outcome)).toBe('Demo names was not added. Its declaration of contract 1 is refused: its address is not 0x and 40 lower-case hexadecimal digits.')
  })

  it('refuses anything that is not the shape it is typed as, rather than throwing', async () => {
    const { deps } = asked({})
    for (const contracts of [[null], [42], [{}], 'x', {}]) {
      const declaration = { type: 'name-resolution', id: 'demo', name: 'Demo names', namespaces: [NAMESPACE], contracts } as unknown as NameResolutionIntegration
      expect(codeOf(await checkNameContracts(declaration, deps)), JSON.stringify(contracts)).toBe('contract-declaration')
    }
  })
})
