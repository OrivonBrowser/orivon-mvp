import { describe, expect, it } from 'vitest'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { codeFactsOf, codeIconOf, connectionsRefresherOf, firstAnswererOf } from '../code-grant-facts.js'

/** The integration an installed provider named `id` is, as the score providers file it here, and the name back from it. */
const identityOf = (id: string): IntegrationIdentity => ({ kind: 'pinned', bundleHash: `sha256:${'ab'.repeat(32)}`, declarationId: id })
const nameOf = (identity: IntegrationIdentity): string => identity.kind === 'pinned' ? identity.declarationId : ''

const provider = (id: string, codes: readonly string[], name = id, where = 'this computer'): CodeProvider => ({ id, name, where, codes, call: async () => null })

describe('codeIconOf', () => {
  it('is the icon the question gives the module, and the network\'s for a code no module describes, so a row always has one', () => {
    const { view } = createStandardsService()
    expect(codeIconOf(view, 'WEB3_SCORE_0_1')).toBe('code-score')
    expect(codeIconOf(view, 'IPFS_0_1')).toBe('code-storage')
    expect(codeIconOf(view, 'SWARM_0_4')).toBe('code-storage')
    expect(codeIconOf(view, 'ETH_NET_0_1')).toBe('code-network')
    expect(codeIconOf(view, 'NOT_A_CODE_0_1')).toBe('code-network')
  })
})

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
    expect(facts('SWARM_0_4')?.icon).toBe('code-storage')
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

  it('names the first provider that is not switched off, as the router goes on to when the first answers every call unavailable, and follows the switch', () => {
    const service = createStandardsService()
    let off = true
    service.providers.add({ ...provider('light', ['ETH_NET_0_1'], 'Helios'), switchedOff: () => off })
    service.providers.add(provider('node', ['ETH_NET_0_1'], 'My node', 'a hosted service'))
    const facts = codeFactsOf(service)
    expect(facts('ETH_NET_0_1')?.answeredBy.read?.name).toBe('My node')
    expect(facts('ETH_NET_0_1')?.answeredBy.broadcast?.name).toBe('My node')
    off = false
    expect(facts('ETH_NET_0_1')?.answeredBy.read?.name).toBe('Helios')
  })

  it('names the first provider that answers when every one that does is switched off, so the question still says who would be turned on', () => {
    const service = createStandardsService()
    service.providers.add({ ...provider('light', ['ETH_NET_0_1'], 'Helios'), switchedOff: () => true })
    service.providers.add({ ...provider('node', ['ETH_NET_0_1'], 'My node'), switchedOff: () => true })
    expect(codeFactsOf(service)('ETH_NET_0_1')?.answeredBy.read?.name).toBe('Helios')
  })

  it('passes a switched-off provider over only for the groups it answers, and leaves one that is not switched off where the order put it', () => {
    const service = createStandardsService()
    service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
    service.providers.add({ ...provider('node', ['ETH_NET_0_1'], 'Read node'), groups: { ETH_NET_0_1: ['read'] }, switchedOff: () => true })
    service.providers.order('ETH_NET_0_1', ['node', 'light'])
    const facts = codeFactsOf(service)('ETH_NET_0_1')
    expect(facts?.answeredBy.read?.name).toBe('Helios')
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

describe('codeFactsOf for a code keyed by namespace', () => {
  const ENS = "Orivon's ENS resolver"
  const resolver = (id: string, name: string, keys?: readonly string[], where = 'this computer'): CodeProvider => ({ ...provider(id, ['NAMES_0_1', 'NAMES_0_2'], name, where), ...(keys === undefined ? {} : { keys }) })

  it('lists every provider that answers the group in the router\'s order, each with the endings it serves, where the first alone was named before', () => {
    const service = createStandardsService()
    service.providers.add(resolver('builtin-ens', ENS, ['.eth']))
    service.providers.add(resolver('fixture-names', 'Fixture names', ['.fixturens']))
    service.connectionLevels.rate('builtin-ens', { level: 2, by: 'Orivon' })
    const facts = codeFactsOf(service)('NAMES_0_1')
    expect(facts?.answeredBy.resolve?.name).toBe(ENS)
    expect(facts?.answerers?.resolve).toEqual([
      { name: ENS, where: 'this computer', connection: { level: 2, by: 'Orivon' }, endings: ['.eth'] },
      { name: 'Fixture names', where: 'this computer', connection: 'not rated', endings: ['.fixturens'] }
    ])
  })

  it('follows the person\'s order, so a resolver placed first is listed first', () => {
    const service = createStandardsService()
    service.providers.add(resolver('builtin-ens', ENS, ['.eth']))
    service.providers.add(resolver('fixture-names', 'Fixture names', ['.fixturens']))
    service.providers.order('NAMES_0_1', ['fixture-names', 'builtin-ens'])
    expect(codeFactsOf(service)('NAMES_0_1')?.answerers?.resolve?.map((line) => line.name)).toEqual(['Fixture names', ENS])
  })

  it('lists a resolver that serves several endings once, with all of them in the order it serves them, and "*" as every other ending', () => {
    const service = createStandardsService()
    // The table in charge hands a resolver that serves several endings back once for each, as the installed rows do.
    const table = [resolver('multi-a', 'Many names', ['.one']), resolver('multi-b', 'Other names', ['.two']), resolver('multi-a', 'Many names', ['.three']), resolver('multi-b', 'Other names', ['*'])]
    service.providers.govern({ providersFor: () => table, coreFor: () => [] })
    expect(codeFactsOf(service)('NAMES_0_1')?.answerers?.resolve?.map((line) => [line.name, line.endings])).toEqual([['Many names', ['.one', '.three']], ['Other names', ['.two', '*']]])
  })

  it('says a provider with no endings of its own answers every ending, and lists each provider for a group it answers only', () => {
    const service = createStandardsService()
    service.providers.add(resolver('everything', 'Any names'))
    service.providers.add({ ...resolver('reads', 'Reading names', ['.read']), groups: { NAMES_0_1: ['resolve'], NAMES_0_2: ['resolve'] } })
    const facts = codeFactsOf(service)
    expect(facts('NAMES_0_1')?.answerers?.resolve?.map((line) => line.endings)).toEqual([undefined, ['.read']])
    expect(facts('NAMES_0_2')?.answerers?.manage?.map((line) => line.name)).toEqual(['Any names'])
  })

  it('lists nothing for a group no provider answers, so the question says that none does', () => {
    const facts = codeFactsOf(createStandardsService())('NAMES_0_1')
    expect(facts?.answeredBy.resolve).toBeUndefined()
    expect(facts?.answerers?.resolve).toBeUndefined()
  })

  it('marks the group of a function that only the first provider of an ending answers, and no other group of a names code', () => {
    const service = createStandardsService()
    service.providers.add({ ...provider('pay', ['NAMES_PAY_0_1', 'NAMES_0_1'], 'Pay names'), keys: ['.fixturens'] })
    const facts = codeFactsOf(service)
    expect(facts('NAMES_PAY_0_1')?.firstAnswers).toEqual({ 'pay-to': true })
    expect(facts('NAMES_0_1')?.firstAnswers).toEqual({})
    expect(facts('NAMES_0_2')?.firstAnswers).toEqual({})
    expect(facts('ETH_NET_0_1')?.firstAnswers).toBeUndefined()
  })

  it('leaves a code keyed by anything but a namespace with the first provider alone, as it was', () => {
    const service = createStandardsService()
    service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
    service.providers.add(provider('node', ['ETH_NET_0_1'], 'My node'))
    service.providers.add({ ...provider('ipfs-a', ['IPFS_0_1'], 'IPFS node'), keys: ['.x'] })
    const facts = codeFactsOf(service)
    expect(facts('ETH_NET_0_1')?.answerers).toBeUndefined()
    expect(facts('IPFS_0_1')?.answerers).toBeUndefined()
  })

  it('asks the score providers about every provider it lists, so no row of the question is drawn unrated that would be rated a moment later', async () => {
    const service = createStandardsService()
    service.providers.add(resolver('builtin-ens', ENS, ['.eth']))
    service.providers.add(resolver('fixture-names', 'Fixture names', ['.fixturens']))
    const asked: string[] = []
    service.connectionLevels.attach({ identityOf, ask: async (identity) => { asked.push(nameOf(identity)) }, known: () => undefined })
    await connectionsRefresherOf(service)(['NAMES_0_1'])
    expect(asked.sort()).toEqual(['builtin-ens', 'fixture-names'])
  })
})

describe('firstAnswererOf', () => {
  const PAY = 'NAMES_PAY_0_1'
  const resolver = (id: string, keys?: readonly string[], name = id): CodeProvider => ({ ...provider(id, [PAY, 'NAMES_0_1'], name), ...(keys === undefined ? {} : { keys }) })
  const first = (service: ReturnType<typeof createStandardsService>, ending: string) => firstAnswererOf(service, PAY, 'pay-to', ending)

  it('is the first provider of the person\'s order that serves the ending, and follows a change of the order', () => {
    const service = createStandardsService()
    service.providers.add(resolver('builtin-ens', ['.eth'], 'ENS'))
    service.providers.add(resolver('installed-eth', ['.eth', '.alt'], 'Installed'))
    expect(first(service, '.eth')).toEqual({ id: 'builtin-ens', name: 'ENS' })
    expect(first(service, '.alt')).toEqual({ id: 'installed-eth', name: 'Installed' })
    service.providers.order(PAY, ['installed-eth', 'builtin-ens'])
    expect(first(service, '.eth')).toEqual({ id: 'installed-eth', name: 'Installed' })
  })

  it('takes the ending in any case, and a provider that declares no endings serves every one', () => {
    const service = createStandardsService()
    service.providers.add(resolver('everything'))
    expect(first(service, '.ETH')?.id).toBe('everything')
    expect(first(service, '.anything')?.id).toBe('everything')
  })

  it('is undefined for an ending nothing serves, for a group nothing answers and for a code that is not keyed by a namespace', () => {
    const service = createStandardsService()
    service.providers.add(resolver('builtin-ens', ['.eth']))
    service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
    expect(first(service, '.nothing')).toBeUndefined()
    expect(firstAnswererOf(service, PAY, 'no-such-group', '.eth')).toBeUndefined()
    expect(firstAnswererOf(service, 'ETH_NET_0_1', 'read', '.eth')).toBeUndefined()
    expect(firstAnswererOf(service, 'NOT_A_CODE_0_1', 'read', '.eth')).toBeUndefined()
    expect(firstAnswererOf(createStandardsService(), PAY, 'pay-to', '.eth')).toBeUndefined()
  })

  it('names the same provider the router asks for a call of that ending, so what the form calls the answerer is who answers', async () => {
    const service = createStandardsService()
    const asked: string[] = []
    const answering = (id: string, keys: readonly string[]): CodeProvider => ({ ...resolver(id, keys), call: async () => { asked.push(id); return { recipient: null, provenance: { by: id, proven: false } } } })
    service.providers.add(answering('other', ['.other']))
    service.providers.add(answering('first', ['.alt']))
    service.providers.add(answering('second', ['.alt']))
    for (const order of [['other', 'first', 'second'], ['second', 'other', 'first']]) {
      service.providers.order(PAY, order)
      asked.length = 0
      await service.router.callInternal('internal:wallet', PAY, 'payTo', ['shop.alt', 60], {})
      expect(asked).toEqual([first(service, '.alt')?.id])
    }
  })
})

describe('connectionsRefresherOf', () => {
  it('rates an installed provider before the facts name it, and leaves a curated one alone', async () => {
    const service = createStandardsService()
    service.providers.add(provider('node', ['ETH_NET_0_1'], 'My node'))
    const asked: string[] = []
    const settled = new Map<string, { level: 1, by: string }>()
    service.connectionLevels.attach({
      identityOf,
      ask: async (identity) => { asked.push(nameOf(identity)); settled.set(nameOf(identity), { level: 1, by: 'Attila' }) },
      known: (identity) => settled.get(nameOf(identity))
    })
    const facts = codeFactsOf(service)
    expect(facts('ETH_NET_0_1')?.answeredBy.read?.connection).toBe('not rated')
    await connectionsRefresherOf(service)(['ETH_NET_0_1', 'NOT_A_CODE_0_1'])
    expect(asked).toEqual(['node'])
    expect(facts('ETH_NET_0_1')?.answeredBy.read?.connection).toEqual({ level: 1, by: 'Attila' })
    service.connectionLevels.rate('node', { level: 2, by: 'Orivon' })
    await connectionsRefresherOf(service)(['ETH_NET_0_1'])
    expect(asked).toEqual(['node'])
  })

  it('asks about the provider the facts name, the first that is not switched off, and about no other', async () => {
    const service = createStandardsService()
    service.providers.add({ ...provider('light', ['ETH_NET_0_1'], 'Helios'), switchedOff: () => true })
    service.providers.add(provider('node', ['ETH_NET_0_1'], 'My node'))
    const asked: string[] = []
    service.connectionLevels.attach({ identityOf, ask: async (identity) => { asked.push(nameOf(identity)) }, known: () => undefined })
    await connectionsRefresherOf(service)(['ETH_NET_0_1'])
    expect(asked).toEqual(['node'])
  })

  it('asks about the first provider that answers each group, so a node placed first for reading leaves the sending to the next', async () => {
    const service = createStandardsService()
    service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
    service.providers.add({ ...provider('node', ['ETH_NET_0_1'], 'Read node'), groups: { ETH_NET_0_1: ['read'] } })
    service.providers.order('ETH_NET_0_1', ['node', 'light'])
    const asked: string[] = []
    service.connectionLevels.attach({ identityOf, ask: async (identity) => { asked.push(nameOf(identity)) }, known: () => undefined })
    await connectionsRefresherOf(service)(['ETH_NET_0_1'])
    expect(asked.sort()).toEqual(['light', 'node'])
  })
})
