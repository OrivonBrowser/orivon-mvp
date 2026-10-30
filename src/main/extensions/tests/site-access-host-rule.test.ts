import { afterEach, describe, expect, it } from 'vitest'
import { normalizePrefs } from '../extension-prefs.js'
import { HOST_ACCESS_RULES, hostAccessFor } from '../extension-host-access.js'
import { setGrantedHostSource } from '../granted-host-rule.js'
import { setSiteAccessHostSource, siteAccessHostRule } from '../site-access-host-rule.js'

const ID = 'a'.repeat(32)
const WIDE = { manifest_version: 3, name: 'x', version: '1', host_permissions: ['<all_urls>'] }
const store = (siteAccess: object, origins: string[] = []) => ({ get: () => normalizePrefs({ siteAccess, granted: { origins } }) })

afterEach(() => { setSiteAccessHostSource(undefined); setGrantedHostSource(undefined) })

describe('siteAccessHostRule', () => {
  it('is the first host access rule, so its no beats a grant', () => {
    expect(HOST_ACCESS_RULES[0]).toBe(siteAccessHostRule)
  })

  it('says no to a URL outside the listed sites, and nothing to one inside', () => {
    setSiteAccessHostSource(store({ mode: 'sites', sites: ['*://a.example/*'] }))
    expect(siteAccessHostRule({ extensionId: ID, url: 'https://a.example/x' })).toBeUndefined()
    expect(siteAccessHostRule({ extensionId: ID, url: 'https://b.example/x' })).toBe(false)
    expect(siteAccessHostRule({ extensionId: ID, url: undefined })).toBeUndefined()
  })

  it('says nothing for all sites, or before a store is handed in', () => {
    expect(siteAccessHostRule({ extensionId: ID, url: 'https://b.example/x' })).toBeUndefined()
    setSiteAccessHostSource(store({ mode: 'all', sites: ['*://a.example/*'] }))
    expect(siteAccessHostRule({ extensionId: ID, url: 'https://b.example/x' })).toBeUndefined()
  })

  it('narrows hostAccessFor at once, ahead of the reload, and over a grant for an origin outside the list', () => {
    expect(hostAccessFor(ID, WIDE, 'https://b.example/x')).toBe(true)
    setSiteAccessHostSource(store({ mode: 'sites', sites: ['*://a.example/*'] }, ['https://b.example/*']))
    setGrantedHostSource(store({}, ['https://b.example/*']))
    expect(hostAccessFor(ID, WIDE, 'https://a.example/x')).toBe(true)
    expect(hostAccessFor(ID, WIDE, 'https://b.example/x')).toBe(false)
  })

  it('limits an empty list to nothing', () => {
    setSiteAccessHostSource(store({ mode: 'sites', sites: [] }))
    expect(hostAccessFor(ID, WIDE, 'https://a.example/x')).toBe(false)
  })
})
