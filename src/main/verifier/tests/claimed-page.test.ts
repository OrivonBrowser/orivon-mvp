import { afterEach, describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { servingIntegrationOf } from '../claimed-page.js'

afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

describe('the integration serving a page of a claimed scheme', () => {
  it('is named as every screen names it: its name, from the site that offered it when a site did', () => {
    BUILTIN_ADDRESSES.claimSchemes([
      { scheme: 'fixone', followsNames: false, by: { row: 'p0123456789ab', name: 'Orivon', site: 'evil.example' } },
      { scheme: 'fixtwo', followsNames: false, by: { row: 'p0123456789ac', name: 'Carried Protocol' } }
    ])
    expect(servingIntegrationOf('https://hello.fixone.orivon/page')).toEqual({ row: 'p0123456789ab', name: 'Orivon from evil.example' })
    expect(servingIntegrationOf('https://hello.fixtwo.orivon/')).toEqual({ row: 'p0123456789ac', name: 'Carried Protocol' })
  })

  it('is nobody for an address no claimed scheme serves, and for text that is no address', () => {
    expect(servingIntegrationOf('https://shop.eth/')).toBeUndefined()
    expect(servingIntegrationOf('not an address')).toBeUndefined()
  })
})
