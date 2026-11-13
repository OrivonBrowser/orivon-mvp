import { describe, expect, it } from 'vitest'
import { createStandardsService } from '../../standards/standards-service.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { codeFactsOf, connectionsRefresherOf } from '../code-grant-facts.js'

const provider = (id: string, codes: readonly string[], name = id, where = 'this computer'): CodeProvider => ({ id, name, where, codes, call: async () => null })

describe('codeFactsOf', () => {
  it('names a module by its title, what each group teaches the answering side, and nothing for a code no module defines', () => {
    const facts = codeFactsOf(createStandardsService())
    expect(facts('ETH_NET_0_1')?.title).toBe('Ethereum network')
    expect(Object.keys(facts('ETH_NET_0_1')?.learns ?? {})).toEqual(['read', 'broadcast'])
    expect(Object.keys(facts('ETH_NET_0_1_READONLY')?.learns ?? {})).toEqual(['read'])
    expect(facts('NOT_A_CODE_0_1')).toBeUndefined()
    expect(facts('not a code')).toBeUndefined()
  })

  it('states what a group can send out, in the install prompt\'s words, for the groups a site is told of, and for no other', () => {
    const facts = codeFactsOf(createStandardsService())
    expect(facts('WEB_FETCH_0_1')?.sends).toEqual({ read: 'Can send what it sees out through the addresses of web pages it reads' })
    for (const code of ['ETH_NET_0_1', 'IPFS_0_2', 'NAMES_0_2', 'SWARM_0_2', 'LLM_0_1', 'WEB3_SCORE_0_1']) {
      expect(Object.values(facts(code)?.sends ?? {}).filter((words) => words !== undefined), code).toEqual([])
    }
  })

  it('draws the icon of the module: a score, a store of files, or a network, though the three are all network nodes by kind', () => {
    const facts = codeFactsOf(createStandardsService())
    expect(facts('WEB3_SCORE_0_1')?.icon).toBe('code-score')
    expect(facts('IPFS_0_1')?.icon).toBe('code-storage')
    expect(facts('SWARM_0_1')?.icon).toBe('code-storage')
    expect(facts('ETH_NET_0_1')?.icon).toBe('code-network')
    expect(facts('BTC_NET_0_1')?.icon).toBe('code-network')
    expect(facts('ETH_PRICE_0_1')?.icon).toBe('code-network')
  })

  it('names the first provider of the person\'s order, how well connected it is, and no provider when nothing answers', () => {
    const service = createStandardsService()
    service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
    service.providers.add(provider('node', ['ETH_NET_0_1'], 'My node', 'a hosted service'))
    service.connectionLevels.rate('light', { level: 2, by: 'Orivon' })
    const facts = codeFactsOf(service)
    expect(facts('ETH_NET_0_1')?.answeredBy.read).toEqual({ name: 'Helios', where: 'this computer', connection: { level: 2, by: 'Orivon' } })
    service.providers.order('ETH_NET_0_1', ['node', 'light'])
    expect(facts('ETH_NET_0_1')?.answeredBy.read).toEqual({ name: 'My node', where: 'a hosted service', connection: 'not rated' })
    expect(facts('BTC_NET_0_1')?.answeredBy.read).toBeUndefined()
  })

  it('names, for each group, the first provider that answers that group, as the router picks it', () => {
    const service = createStandardsService()
    service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
    service.providers.add({ ...provider('node', ['ETH_NET_0_1'], 'Read node'), groups: { ETH_NET_0_1: ['read'] } })
    service.providers.order('ETH_NET_0_1', ['node', 'light'])
    const facts = codeFactsOf(service)('ETH_NET_0_1')
    expect(facts?.answeredBy.read?.name).toBe('Read node')
    expect(facts?.answeredBy.broadcast?.name).toBe('Helios')
  })

  it('names the browser\'s own provider for the series group of ETH_0_1, which an installed provider that declares the code never answers', () => {
    const service = createStandardsService()
    service.providers.add(provider('crypto', ['ETH_0_1'], 'Another Crypto', 'a hidden page'))
    expect(codeFactsOf(service)('ETH_0_1')?.answeredBy.series).toBeUndefined()
    expect(codeFactsOf(service)('ETH_0_1')?.answeredBy.sign?.name).toBe('Another Crypto')
    service.providers.add({ ...provider('own', ['ETH_0_1'], 'Orivon Ethereum'), groups: { ETH_0_1: ['series'] } }, { core: true })
    expect(codeFactsOf(service)('ETH_0_1')?.answeredBy.series?.name).toBe('Orivon Ethereum')
    expect(codeFactsOf(service)('ETH_0_1')?.answeredBy.sign?.name).toBe('Another Crypto')
  })

  it('tells a site what the series group teaches and says nothing of what it sends out beside it', () => {
    const facts = codeFactsOf(createStandardsService())('ETH_0_1')
    expect(facts?.learns.series).toBe('the transactions of each series you confirm, and how each ended: its hash, its block, what it cost, and which of the site\'s conditions no longer held')
    expect(facts?.sends?.series).toBeUndefined()
  })

  it('reads the providers of the module that defines a profile, never of the profile', () => {
    const service = createStandardsService()
    service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
    const readonly = codeFactsOf(service)('ETH_NET_0_1_READONLY')
    expect(readonly?.answeredBy.read?.name).toBe('Helios')
    expect(readonly?.answeredBy.broadcast).toBeUndefined()
  })

  it('names the browser\'s own provider for a code the browser answers itself, never one added', () => {
    const service = createStandardsService()
    service.providers.add(provider('extra', ['CRYPTO_ACCESS_0_1'], 'Extra'))
    service.providers.add(provider('core', ['CRYPTO_ACCESS_0_1'], 'Orivon'), { core: true })
    const [first] = Object.values(codeFactsOf(service)('CRYPTO_ACCESS_0_1')?.answeredBy ?? {})
    expect(first?.name).toBe('Orivon')
  })

  it('reads a provider added after the first question at the next one', () => {
    const service = createStandardsService()
    const facts = codeFactsOf(service)
    expect(facts('IPFS_0_1')?.answeredBy.read).toBeUndefined()
    service.providers.add(provider('kubo', ['IPFS_0_1'], 'IPFS node'))
    expect(facts('IPFS_0_1')?.answeredBy.read?.name).toBe('IPFS node')
  })
})

describe('connectionsRefresherOf', () => {
  it('rates an installed provider before the facts name it, and leaves a curated one alone', async () => {
    const service = createStandardsService()
    service.providers.add(provider('node', ['ETH_NET_0_1'], 'My node'))
    const asked: string[] = []
    const settled = new Map<string, { level: 1, by: string }>()
    service.connectionLevels.attach({
      contentIdOf: (id) => `connection:${id}`,
      ask: async (id) => { asked.push(id); settled.set(id, { level: 1, by: 'Attila' }) },
      known: (id) => settled.get(id)
    })
    const facts = codeFactsOf(service)
    expect(facts('ETH_NET_0_1')?.answeredBy.read?.connection).toBe('not rated')
    await connectionsRefresherOf(service)(['ETH_NET_0_1', 'NOT_A_CODE_0_1'])
    expect(asked).toEqual(['connection:node'])
    expect(facts('ETH_NET_0_1')?.answeredBy.read?.connection).toEqual({ level: 1, by: 'Attila' })
    service.connectionLevels.rate('node', { level: 2, by: 'Orivon' })
    await connectionsRefresherOf(service)(['ETH_NET_0_1'])
    expect(asked).toEqual(['connection:node'])
  })

  it('asks about the first provider that answers each group, so a node placed first for reading leaves the sending to the next', async () => {
    const service = createStandardsService()
    service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
    service.providers.add({ ...provider('node', ['ETH_NET_0_1'], 'Read node'), groups: { ETH_NET_0_1: ['read'] } })
    service.providers.order('ETH_NET_0_1', ['node', 'light'])
    const asked: string[] = []
    service.connectionLevels.attach({ contentIdOf: (id) => `connection:${id}`, ask: async (id) => { asked.push(id) }, known: () => undefined })
    await connectionsRefresherOf(service)(['ETH_NET_0_1'])
    expect(asked.sort()).toEqual(['connection:light', 'connection:node'])
  })
})
