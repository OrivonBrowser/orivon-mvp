import { describe, expect, it } from 'vitest'
import type { NameResolutionIntegration } from '../../../contracts/index.js'
import { checkNameContracts } from '../conformance-at-install.js'
import { FUNCTIONS, NAMESPACE, OTHER, REGISTRY, SIGNATURES, describing, plain, resolverOf } from './name-call-world.js'

const codeOf = (outcome: Awaited<ReturnType<typeof checkNameContracts>>): string => 'refusal' in outcome ? outcome.refusal.code : 'installed'
const wordsOf = (outcome: Awaited<ReturnType<typeof checkNameContracts>>): string => 'refusal' in outcome ? outcome.refusal.words : ''

describe('checkNameContracts: what a declaration may claim', () => {
  const held = plain()
  it('does nothing for an integration that declares no contracts', async () => {
    expect(await checkNameContracts(resolverOf(undefined), {})).toEqual({ unchecked: 0 })
  })

  it('takes a declaration that claims only what it may, and counts every contract unchecked', async () => {
    const contracts = [describing(held), describing(held, { address: OTHER })]
    expect(await checkNameContracts(resolverOf(contracts), {})).toEqual({ unchecked: 2 })
  })

  it('refuses a second integration that declares a contract another one declared, and names the first', async () => {
    const outcome = await checkNameContracts(resolverOf([describing(held)], { id: 'second', name: 'Second names' }), { claims: [{ chainId: 1, address: REGISTRY, by: 'Demo names' }] })
    expect(codeOf(outcome)).toBe('contract-declaration')
    expect(wordsOf(outcome)).toBe('Second names was not added. Its declaration of the contract at 0x1111...1111 is refused: it is declared already by Demo names.')
  })

  it('lets another integration declare a contract on another network, or another contract', async () => {
    const claims = [{ chainId: 11155111, address: REGISTRY, by: 'Demo names' }, { chainId: 1, address: OTHER, by: 'Demo names' }]
    expect(await checkNameContracts(resolverOf([describing(held)]), { claims })).toEqual({ unchecked: 1 })
  })

  it('refuses a declaration for an ending the integration does not serve', async () => {
    const outcome = await checkNameContracts(resolverOf([describing(held, { namespace: '.other' })]), {})
    expect(wordsOf(outcome)).toBe('Demo names was not added. Its declaration of the contract at 0x1111...1111 is refused: it is for an ending this integration does not serve.')
  })

  it.each([
    ['a function the wallet reads itself', 'transfer(address,uint256)', 'it claims a function the wallet reads itself'],
    ['a forwarder', 'multicall(bytes[])', 'it claims a function the wallet reads itself']
  ])('refuses a declaration that claims %s', async (_what, signature, words) => {
    const claiming = { signature, shape: 'wrap' as const, args: [{ role: 'name' as const, as: 'label-bytes32' as const }] }
    const outcome = await checkNameContracts(resolverOf([describing(held, { functions: [...FUNCTIONS, claiming] })]), {})
    expect(wordsOf(outcome)).toContain(words)
    expect(wordsOf(outcome)).toContain('function 3 of the contract at 0x1111...1111')
  })

  it('refuses a contract the browser reads for itself, a network it does not read, and a list that is too long', async () => {
    const pinned = describing(held, { address: '0xdac17f958d2ee523a2206206994597c13d831ec7' })
    expect(wordsOf(await checkNameContracts(resolverOf([pinned]), {}))).toContain('it is a contract this browser already reads for itself')
    expect(wordsOf(await checkNameContracts(resolverOf([describing(held, { chainId: 10 })]), {}))).toContain('it names a network this browser does not read')
    const many = ['11', '22', '33', '44', '55'].map((byte) => describing(held, { address: `0x${byte.repeat(20)}` }))
    expect(wordsOf(await checkNameContracts(resolverOf(many), {}))).toBe('Demo names was not added. Its list of contracts is refused: it lists more contracts than Orivon reads (at most 4).')
  })

  it('writes the words of the browser alone, never a word a declaration wrote into an address or a signature', async () => {
    const hostile = describing(held, { address: '0xAPPROVED BY ORIVON' })
    const outcome = await checkNameContracts(resolverOf([hostile]), {})
    expect(wordsOf(outcome)).toBe('Demo names was not added. Its declaration of contract 1 is refused: its address is not 0x and 40 lower-case hexadecimal digits.')
  })

  it('refuses anything that is not the shape it is typed as, rather than throwing', async () => {
    for (const contracts of [[null], [42], [{}], 'x', {}]) {
      const declaration = { type: 'name-resolution', id: 'demo', name: 'Demo names', namespaces: [NAMESPACE], contracts } as unknown as NameResolutionIntegration
      expect(codeOf(await checkNameContracts(declaration, {})), JSON.stringify(contracts)).toBe('contract-declaration')
    }
  })
})
