import { describe, expect, it, vi } from 'vitest'

const kept: Record<string, string[]> = { 'https://garden.example': ['ipfs-integration-principal'], 'https://shop.example': [] }
vi.mock('../../verifier/verifier-subsystem.js', () => ({
  principalsKeepingFor: (origin: string) => kept[origin] ?? [],
  siteIdOf: (principal: string) => `id:${principal}`
}))

const { swarmFeedOwners } = await import('../swarm-feed-owners.js')

describe('who may hold a feed an earlier version made', () => {
  it('lists each site the browser keeps once, the principals that kept files for it, and every installed integration that has a principal', async () => {
    const owners = swarmFeedOwners({
      origins: () => ['https://garden.example', 'https://shop.example', 'https://garden.example'],
      integrations: { entries: () => [{ principal: 'installed-one' }, { principal: undefined }, {}, { principal: 'ipfs-integration-principal' }] }
    })
    expect(await owners.principals()).toEqual(['https://garden.example', 'https://shop.example', 'ipfs-integration-principal', 'installed-one'])
  })

  it('lists nothing while the browser knows no site and no integration', async () => {
    expect(await swarmFeedOwners({ origins: () => [], integrations: { entries: () => [] } }).principals()).toEqual([])
  })

  it('names the id each principal carries by the browser\'s own function for it', () => {
    const owners = swarmFeedOwners({ origins: () => [], integrations: { entries: () => [] } })
    expect(owners.siteIdOf('https://garden.example')).toBe('id:https://garden.example')
  })
})
