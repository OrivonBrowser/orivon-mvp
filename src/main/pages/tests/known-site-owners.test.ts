import { describe, expect, it, vi } from 'vitest'

const kept: Record<string, string[]> = { 'https://garden.example': ['a-keeping-principal'], 'https://shop.example': [] }
vi.mock('../../verifier/verifier-subsystem.js', () => ({
  principalsKeepingFor: (origin: string) => kept[origin] ?? [],
  siteIdOf: (principal: string) => `id:${principal}`
}))

const { knownSiteOwners } = await import('../known-site-owners.js')

describe('who may own what an earlier version kept for a site', () => {
  it('lists each site the browser keeps once, the principals that kept files for it, and every installed integration that has a principal', async () => {
    const owners = knownSiteOwners({
      origins: () => ['https://garden.example', 'https://shop.example', 'https://garden.example'],
      integrations: { entries: () => [{ principal: 'installed-one' }, { principal: undefined }, {}, { principal: 'a-keeping-principal' }] }
    })
    expect(await owners.principals()).toEqual(['https://garden.example', 'https://shop.example', 'a-keeping-principal', 'installed-one'])
  })

  it('lists nothing while the browser knows no site and no integration', async () => {
    expect(await knownSiteOwners({ origins: () => [], integrations: { entries: () => [] } }).principals()).toEqual([])
  })

  it('names the id each principal carries by the browser\'s own function for it', () => {
    const owners = knownSiteOwners({ origins: () => [], integrations: { entries: () => [] } })
    expect(owners.siteIdOf('https://garden.example')).toBe('id:https://garden.example')
  })
})
