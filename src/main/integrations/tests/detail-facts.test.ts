import { describe, expect, it, vi } from 'vitest'
import type { SofteningLookup } from '../../consent/score-softening.js'
import { detailFactsOf, providerIdOf } from '../detail-facts.js'
import type { DetailFactsSources } from '../detail-facts.js'
import type { ConnectionRating } from '../../standards/connection-levels.js'
import { createIntegrationsService } from '../integrations-service.js'
import { networkNodeRows } from '../../network-nodes/builtins.js'
import { builtIn, installed, nodeDeclaration, profile } from './support.js'

const RATED: ConnectionRating = { level: 2, by: 'Orivon' }

function rows () {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY')])
  expect(service.install(installed(nodeDeclaration('mine', ['IPFS_0_1']), 'IPFS_0_1')).ok).toBe(true)
  return service.entries()
}

function sources (extra: Partial<DetailFactsSources> = {}, levels: { refresh?: () => Promise<ConnectionRating | 'not rated'>, levelOf?: () => ConnectionRating | 'not rated' } = {}): DetailFactsSources {
  return {
    standards: {
      view: { describe: (code: string) => code === 'ETH_NET_0_1_READONLY' ? { title: 'Ethereum network' } : undefined },
      connectionLevels: { levelOf: levels.levelOf ?? (() => 'not rated'), refresh: levels.refresh ?? (async () => RATED) }
    } as unknown as DetailFactsSources['standards'],
    healthOf: () => ({ status: 'working' }),
    restarts: new Map(),
    ...extra
  }
}

describe('what an integration\'s page reads of the browser', () => {
  it('names a code by the title of its module, and says nothing of one it does not know', () => {
    const facts = detailFactsOf(sources())
    expect(facts.titleOf('ETH_NET_0_1_READONLY')).toBe('Ethereum network')
    expect(facts.titleOf('XMR_0_1')).toBeUndefined()
  })

  it('asks for the connection of the provider that answers for the row: a built-in\'s is bound at start, an installed one is told apart by its id', async () => {
    const [helios, mine] = rows()
    const refresh = vi.fn(async () => RATED)
    const facts = detailFactsOf(sources({}, { refresh }))
    expect(providerIdOf(mine as never)).toBe(mine?.id)
    expect(await facts.connectionOf(helios as never)).toEqual(RATED)
    expect(refresh).toHaveBeenCalledWith(providerIdOf(helios as never), expect.any(Number))
  })

  it('answers for a built-in row by the provider its description names', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([builtIn('mine', 'crypto', 'XMR_0_1', { provider: 'builtin-mine-provider' }), builtIn('other', 'crypto', 'ABC_0_1')])
    const [named, unnamed] = service.entries()
    expect(providerIdOf(named as never)).toBe('builtin-mine-provider')
    expect(providerIdOf(unnamed as never)).toBe('builtin:other')
  })

  it('reads the provider a row names only on a built-in: an installed row is told apart by its id whatever it carries', () => {
    const [, mine] = rows()
    expect(providerIdOf({ ...mine, provider: 'builtin-other-provider' } as never)).toBe(mine?.id)
  })

  it('asks for the connection of a built-in node run in the main process under the id of the provider that answers for it', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns(networkNodeRows())
    const [node] = service.entries()
    const refresh = vi.fn(async () => ({ level: 1, by: 'Orivon' }) as ConnectionRating)
    expect(providerIdOf(node as never)).toBe('builtin-ethfs')
    expect(await detailFactsOf(sources({}, { refresh })).connectionOf(node as never)).toEqual({ level: 1, by: 'Orivon' })
    expect(refresh).toHaveBeenCalledWith('builtin-ethfs', expect.any(Number))
  })

  it('does not wait for a rating that does not come: it answers what is known', async () => {
    vi.useFakeTimers()
    try {
      const [helios] = rows()
      const facts = detailFactsOf(sources({}, { refresh: () => new Promise(() => {}), levelOf: () => 'not rated' }))
      const answer = facts.connectionOf(helios as never)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await answer).toBe('not rated')
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads the score badge of the offering site, and nothing when the providers say none or are late', async () => {
    const rated: SofteningLookup = async () => ({ level: undefined, badge: { level: 3, by: 'Attila' } })
    expect(await detailFactsOf(sources({ softeningFor: rated })).scoreOf?.('https://site.example')).toEqual({ level: 3, by: 'Attila' })
    const none: SofteningLookup = async () => ({ level: undefined, badge: undefined })
    expect(await detailFactsOf(sources({ softeningFor: none })).scoreOf?.('https://site.example')).toBeUndefined()
    vi.useFakeTimers()
    try {
      const late: SofteningLookup = () => new Promise(() => {})
      const answer = detailFactsOf(sources({ softeningFor: late })).scoreOf?.('https://site.example')
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await answer).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says a row is switched off when the provider that answers for it says so, the fact the consent sheet reads, and for no other row', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { provides: ['ETH_NET_0_1_READONLY'] })])
    expect(service.install(installed(nodeDeclaration('mine', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY')).ok).toBe(true)
    const [helios, mine] = service.entries()
    let off = true
    const provider = (id: string, switchedOff?: () => boolean) => ({ id, codes: ['ETH_NET_0_1'], ...(switchedOff === undefined ? {} : { switchedOff }) })
    const held = [provider(providerIdOf(helios as never), () => off), provider(providerIdOf(mine as never))]
    const providers = { held: (code: string) => code === 'ETH_NET_0_1' ? held : [] }
    const facts = detailFactsOf(sources({ standards: { ...sources().standards, providers } as unknown as DetailFactsSources['standards'] }))
    expect(facts.switchedOff?.(helios as never)).toBe(true)
    expect(facts.switchedOff?.(mine as never)).toBe(false)
    off = false
    expect(facts.switchedOff?.(helios as never)).toBe(false)
  })

  it('has no score to ask for without the lookup, and no site grants before the broker starts', () => {
    const facts = detailFactsOf(sources())
    expect(facts.scoreOf).toBeUndefined()
    expect(facts.siteGrants()).toEqual([])
  })

  it('lists every code each registered site holds, with when it was granted', () => {
    const broker = {
      app: { registeredOriginsSync: () => ['https://a.example', 'https://b.example'] },
      use: { granted: (origin: string) => origin === 'https://a.example' ? [{ code: 'IPFS_0_1', grantedAt: 5, group: 'read' }, { code: 'XMR_0_1', grantedAt: 6 }] : [] }
    } as unknown as DetailFactsSources['broker']
    expect(detailFactsOf(sources({ broker })).siteGrants()).toEqual([
      { origin: 'https://a.example', code: 'IPFS_0_1', grantedAt: 5 },
      { origin: 'https://a.example', code: 'XMR_0_1', grantedAt: 6 }
    ])
  })

  it('passes the nodes that restart on, and leaves the reason Orivon turned a row off to the domain', () => {
    const restarts = new Map([['builtin:ipfs-node', async () => {}]])
    const facts = detailFactsOf(sources({ restarts }))
    expect(facts.restarts).toBe(restarts)
    expect(facts.revocationOf).toBeUndefined()
  })
})
