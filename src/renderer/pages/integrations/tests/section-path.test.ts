import { describe, expect, it } from 'vitest'
import { addressOfRest, restOfAddress, SECTION_PATH } from '../section-path.js'

describe('restOfAddress', () => {
  it('is what follows the section, with its query and hash', () => {
    expect(restOfAddress('/integrations')).toBe('')
    expect(restOfAddress('/integrations/type/network-node')).toBe('/type/network-node')
    expect(restOfAddress('/integrations/type/extension/details?id=a%20b#top')).toBe('/type/extension/details?id=a%20b#top')
    expect(restOfAddress('/integrations#sc-abc')).toBe('#sc-abc')
  })

  it('is null for an address outside the section', () => {
    for (const address of ['/', '/settings', '/integrationsx', '/privacy/integrations', 'orivon://settings/search']) expect(restOfAddress(address), address).toBeNull()
  })
})

describe('addressOfRest', () => {
  it('puts the section ahead of the rest, and a slash ahead of a rest without one', () => {
    expect(addressOfRest('')).toBe(SECTION_PATH)
    expect(addressOfRest('/health')).toBe('/integrations/health')
    expect(addressOfRest('?x=1')).toBe('/integrations?x=1')
    expect(addressOfRest('#sc-abc')).toBe('/integrations#sc-abc')
    expect(addressOfRest('health')).toBe('/integrations/health')
  })

  it('reads back as the rest it was made from', () => {
    for (const rest of ['', '/type/health', '/type/extension/details?id=a%20b', '/type/extension/shortcuts#sc-x']) expect(restOfAddress(addressOfRest(rest))).toBe(rest)
  })
})
