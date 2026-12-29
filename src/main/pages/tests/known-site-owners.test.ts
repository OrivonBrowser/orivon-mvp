import { describe, expect, it, vi } from 'vitest'

const kept: Record<string, string[]> = { 'https://garden.example': ['a-keeping-principal'], 'https://shop.example': [] }
const handed: Array<{ space: { principal: string, origin?: string, through?: string }, host: string }> = []
let cannotName = false
vi.mock('../../verifier/verifier-subsystem.js', () => ({
  principalsKeepingFor: (origin: string) => kept[origin] ?? [],
  verifierSiteId: (space: { principal: string, origin?: string, through?: string }, host: string) => {
    if (cannotName) throw new Error('the id of the site this call serves cannot be named')
    handed.push({ space, host })
    return `id:${space.principal}`
  },
  verifierSiteIdNamed: (principal: string) => {
    if (cannotName) throw new Error('the id cannot be named')
    return `named:${principal}`
  },
  verifierSiteIdsOf: (principals: readonly string[], host: string) => principals.map((principal) => [`every:${host}:${principal}`])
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

  it('names the id each principal is handed by the function every call is handed its id by, in the shared profile and for the host asked', () => {
    const owners = knownSiteOwners({ origins: () => [], integrations: { entries: () => [] } })
    handed.length = 0
    expect(owners.siteIdOf('https://garden.example', 'the-node-host')).toBe('id:https://garden.example')
    // No origin and no chain: the shared profile's id of the principal itself, as a call made for it is handed.
    expect(handed).toEqual([{ space: { principal: 'https://garden.example' }, host: 'the-node-host' }])
  })

  it('names no id while the browser cannot name one, so the record it would have carried stays where it is', () => {
    const owners = knownSiteOwners({ origins: () => [], integrations: { entries: () => [] } })
    cannotName = true
    try {
      expect(owners.siteIdOf('https://garden.example', 'the-node-host')).toBeUndefined()
    } finally {
      cannotName = false
    }
  })

  it('names the id a call is handed with no host recorded for it, and none while the browser cannot name it', () => {
    const owners = knownSiteOwners({ origins: () => [], integrations: { entries: () => [] } })
    handed.length = 0
    expect(owners.idOf('https://garden.example')).toBe('named:https://garden.example')
    expect(handed).toEqual([])
    cannotName = true
    try {
      expect(owners.idOf('https://garden.example')).toBeUndefined()
    } finally {
      cannotName = false
    }
  })

  it('hands every id of each principal to the host asked, one list for each', () => {
    const owners = knownSiteOwners({ origins: () => [], integrations: { entries: () => [] } })
    expect(owners.siteIdsOf(['one', 'two'], 'the-node-host')).toEqual([['every:the-node-host:one'], ['every:the-node-host:two']])
  })
})
