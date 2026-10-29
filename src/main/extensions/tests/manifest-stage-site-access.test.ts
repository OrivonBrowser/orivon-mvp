import { describe, expect, it } from 'vitest'
import { normalizePrefs } from '../extension-prefs.js'
import { applySiteAccessStage } from '../manifest-stage-site-access.js'

const prefs = (mode: 'all' | 'sites' | 'click', sites: string[]) => normalizePrefs({ siteAccess: { mode, sites } })
const LIST = ['*://a.example/*', 'https://b.example/*']

const MV3 = {
  manifest_version: 3,
  name: 'x',
  permissions: ['storage', 'tabs'],
  host_permissions: ['<all_urls>'],
  optional_host_permissions: ['https://c.example/*'],
  content_scripts: [
    { matches: ['<all_urls>'], js: ['all.js'], run_at: 'document_idle' },
    { matches: ['https://c.example/*'], js: ['c.js'] },
    { matches: ['https://*.example/*'], exclude_matches: ['https://*.example/private/*'], js: ['wide.js'], world: 'MAIN' }
  ]
}

describe('applySiteAccessStage', () => {
  it('returns the manifest it was given for all sites, whatever list is stored', () => {
    expect(applySiteAccessStage(MV3, prefs('all', []))).toBe(MV3)
    expect(applySiteAccessStage(MV3, prefs('all', LIST))).toBe(MV3)
  })

  it('cuts host_permissions and every content script down to the listed sites', () => {
    const out = applySiteAccessStage(MV3, prefs('sites', LIST))
    expect(out['host_permissions']).toEqual(['*://a.example/*', 'https://b.example/*'])
    expect(out['content_scripts']).toEqual([
      { matches: ['*://a.example/*', 'https://b.example/*'], js: ['all.js'], run_at: 'document_idle' },
      { matches: ['https://a.example/*', 'https://b.example/*'], exclude_matches: ['https://*.example/private/*'], js: ['wide.js'], world: 'MAIN' }
    ])
  })

  it('drops a content script that no listed site covers, and keeps everything that is not a site', () => {
    const out = applySiteAccessStage(MV3, prefs('sites', LIST))
    expect(JSON.stringify(out['content_scripts'])).not.toContain('c.js')
    expect(out['permissions']).toEqual(['storage', 'tabs'])
    expect(out['optional_host_permissions']).toEqual(['https://c.example/*'])
    expect(out['name']).toBe('x')
  })

  it('leaves no host access for an empty list, and keeps the keys so the manifest stays valid', () => {
    const out = applySiteAccessStage(MV3, prefs('sites', []))
    expect(out['host_permissions']).toEqual([])
    expect(out['content_scripts']).toEqual([])
  })

  it('limits a granted origin the same way: the granted stage has run before this one', () => {
    const merged = { ...MV3, host_permissions: ['https://c.example/*'] }
    expect(applySiteAccessStage(merged, prefs('sites', LIST))['host_permissions']).toEqual([])
  })

  it('cuts the host patterns MV2 lists in permissions, and leaves its API names', () => {
    const mv2 = { manifest_version: 2, permissions: ['webRequest', '<all_urls>', 'storage', 'https://c.example/*'], content_scripts: [{ matches: ['http://*/*'], js: ['x.js'] }] }
    const out = applySiteAccessStage(mv2, prefs('sites', LIST))
    expect(out['permissions']).toEqual(['webRequest', 'storage', '*://a.example/*', 'https://b.example/*'])
    expect(out['content_scripts']).toEqual([{ matches: ['http://a.example/*'], js: ['x.js'] }])
    expect(out).not.toHaveProperty('host_permissions')
  })

  it('treats a stored "click" as the list, since nothing here can grant a clicked tab', () => {
    expect(applySiteAccessStage(MV3, prefs('click', LIST))['host_permissions']).toEqual(['*://a.example/*', 'https://b.example/*'])
    expect(applySiteAccessStage(MV3, prefs('click', []))['host_permissions']).toEqual([])
  })

  it('does not widen anything: a stored entry that is no site is dropped', () => {
    const out = applySiteAccessStage(MV3, prefs('sites', ['<all_urls>', '*://*/*', '*://a.example/*']))
    expect(out['host_permissions']).toEqual(['*://a.example/*'])
  })

  it('leaves a manifest without host access or content scripts as it is', () => {
    const plain = { manifest_version: 3, name: 'x', permissions: ['storage'] }
    expect(applySiteAccessStage(plain, prefs('sites', LIST))).toEqual(plain)
  })

  it('does not change its input', () => {
    const before = JSON.stringify(MV3)
    applySiteAccessStage(MV3, prefs('sites', LIST))
    expect(JSON.stringify(MV3)).toBe(before)
  })
})
