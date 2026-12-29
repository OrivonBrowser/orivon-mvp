import { describe, expect, it, vi } from 'vitest'
import { OFFERED_MODES, setSiteAccess, siteAccessPart } from '../details-site-access.js'
import { DETAIL_PARTS } from '../extensions-detail-parts.js'
import { EXTENSION_PAGE_COMMANDS } from '../extensions-page-commands.js'
import type { ExtensionsDomainDeps } from '../extensions-domain.js'
import { createExtensionPrefsStore } from '../extension-prefs-runner.js'
import type { ExtensionFacts } from '../extensions-view.js'
import type { InstalledExtension } from '../registry.js'
import { MAX_SITES } from '../site-access-patterns.js'

const ID = 'a'.repeat(32)
const entry = { id: ID } as InstalledExtension
const withHosts = { manifestFacts: { hostPatterns: ['<all_urls>'] } } as unknown as ExtensionFacts
const noHosts = { manifestFacts: { hostPatterns: [] } } as unknown as ExtensionFacts

function setup (isPrivate = false) {
  const prefs = createExtensionPrefsStore(null)
  const applyManifest = vi.fn(async () => await Promise.resolve('applied'))
  const deps = { prefs, isPrivate, extensions: { list: () => [entry], applyManifest } } as unknown as ExtensionsDomainDeps
  return { prefs, deps, applyManifest }
}

describe('the "Site access" part', () => {
  it('is registered, with its command', () => {
    expect(DETAIL_PARTS).toContain(siteAccessPart)
    expect(EXTENSION_PAGE_COMMANDS['setSiteAccess']).toBe(setSiteAccess)
  })

  it('offers all sites and the list, and leaves "when you click" out', () => {
    expect(OFFERED_MODES).toEqual(['all', 'sites'])
  })

  it('says all sites for an extension that is not limited, with the list kept for later', () => {
    const { deps, prefs } = setup()
    expect(siteAccessPart(entry, withHosts, deps)).toEqual({ siteAccessChoice: { mode: 'all', sites: [], modes: ['all', 'sites'] } })
    prefs.update(ID, { siteAccess: { mode: 'all', sites: ['*://a.example/*'] } })
    expect(siteAccessPart(entry, withHosts, deps)).toEqual({ siteAccessChoice: { mode: 'all', sites: [{ value: '*://a.example/*', label: 'a.example' }], modes: ['all', 'sites'] } })
  })

  it('says the list, in words, for a limited extension', () => {
    const { deps, prefs } = setup()
    prefs.update(ID, { siteAccess: { mode: 'sites', sites: ['*://*.a.example/*', 'https://b.example/app/*'] } })
    expect(siteAccessPart(entry, noHosts, deps)).toEqual({
      siteAccessChoice: {
        mode: 'sites',
        sites: [{ value: '*://*.a.example/*', label: 'a.example and its subdomains' }, { value: 'https://b.example/app/*', label: 'https://b.example/app/*' }],
        modes: ['all', 'sites']
      }
    })
  })

  it('shows a stored "click" as the list, which is what it does', () => {
    const { deps, prefs } = setup()
    prefs.update(ID, { siteAccess: { mode: 'click', sites: [] } })
    expect(siteAccessPart(entry, noHosts, deps)).toMatchObject({ siteAccessChoice: { mode: 'sites', sites: [] } })
  })

  it('is left out for an extension that declares no site access, and inside a private window', () => {
    expect(siteAccessPart(entry, noHosts, setup().deps)).toEqual({})
    expect(siteAccessPart(entry, {} as ExtensionFacts, setup().deps)).toEqual({})
    expect(siteAccessPart(entry, withHosts, setup(true).deps)).toEqual({})
  })
})

describe('setSiteAccess', () => {
  it('stores the mode and the normalised list, and reloads the extension', () => {
    const { deps, prefs, applyManifest } = setup()
    expect(setSiteAccess({ id: ID, mode: 'sites', sites: ['Example.com', 'https://b.example/page', 'example.com'] }, deps)).toEqual({ ok: true })
    expect(prefs.get(ID).siteAccess).toEqual({ mode: 'sites', sites: ['*://example.com/*', 'https://b.example/*'] })
    expect(applyManifest).toHaveBeenCalledWith(ID, 'now')
  })

  it('keeps the list when going back to all sites', () => {
    const { deps, prefs } = setup()
    setSiteAccess({ id: ID, mode: 'sites', sites: ['example.com'] }, deps)
    expect(setSiteAccess({ id: ID, mode: 'all', sites: ['example.com'] }, deps)).toEqual({ ok: true })
    expect(prefs.get(ID).siteAccess).toEqual({ mode: 'all', sites: ['*://example.com/*'] })
  })

  it('refuses a site that is no site, naming it, and changes nothing', () => {
    const { deps, prefs, applyManifest } = setup()
    for (const site of ['*', '<all_urls>', 'example.com:8080', 'ftp://example.com', 'not a site']) {
      const reply = setSiteAccess({ id: ID, mode: 'sites', sites: ['example.com', site] }, deps)
      expect(reply).toMatchObject({ ok: false })
      expect((reply as { message: string }).message).toContain(site)
    }
    expect(prefs.get(ID).siteAccess).toEqual({ mode: 'all', sites: [] })
    expect(applyManifest).not.toHaveBeenCalled()
  })

  it('refuses more sites than the list holds', () => {
    const { deps, prefs } = setup()
    const sites = Array.from({ length: MAX_SITES + 1 }, (_, index) => `s${String(index)}.example`)
    expect(setSiteAccess({ id: ID, mode: 'sites', sites }, deps)).toMatchObject({ ok: false })
    expect(prefs.get(ID).siteAccess.sites).toEqual([])
  })

  it('refuses a request that is malformed, for a mode that is not offered, or for an extension that is not installed', () => {
    const { deps, prefs, applyManifest } = setup()
    const bad: Array<Record<string, unknown>> = [
      {}, { id: ID }, { id: ID, mode: 'sites' }, { id: ID, mode: 'sites', sites: 'example.com' }, { id: ID, mode: 'sites', sites: [7] },
      { id: ID, mode: 'click', sites: [] }, { id: ID, mode: 'bogus', sites: [] }, { id: 7, mode: 'all', sites: [] },
      { id: 'b'.repeat(32), mode: 'sites', sites: [] }
    ]
    for (const body of bad) expect(setSiteAccess(body, deps)).toBeUndefined()
    expect(prefs.get(ID).siteAccess).toEqual({ mode: 'all', sites: [] })
    expect(applyManifest).not.toHaveBeenCalled()
  })

  it('refuses from a private window, where the copies are not changed', () => {
    const { deps, prefs } = setup(true)
    expect(setSiteAccess({ id: ID, mode: 'sites', sites: [] }, deps)).toBeUndefined()
    expect(prefs.get(ID).siteAccess.mode).toBe('all')
  })

  it('reports a failed reload in the log, not to the page', async () => {
    const { deps, applyManifest } = setup()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    applyManifest.mockRejectedValueOnce(new Error('boom'))
    expect(setSiteAccess({ id: ID, mode: 'sites', sites: [] }, deps)).toEqual({ ok: true })
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})
