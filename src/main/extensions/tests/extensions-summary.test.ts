import { describe, expect, it } from 'vitest'
import type { ExtensionManifestFacts } from '../../../broker/policy/extension-manifest.js'
import { createExtensionPrefsStore } from '../extension-prefs-runner.js'
import type { ExtensionPrefs } from '../extension-prefs.js'
import type { ExtensionsDomainDeps } from '../extensions-domain.js'
import type { ExtensionFacts } from '../extensions-view.js'
import { accessChip, scoreChip, sourceChip, summarizeExtension, summaryPart } from '../extensions-summary.js'
import type { InstalledExtension } from '../registry.js'

const ENTRY: InstalledExtension = {
  id: 'abcdefghijklmnopabcdefghijklmnop',
  name: 'Registry name',
  version: '1.0.0',
  enabled: true,
  installedAt: 1,
  updatedAt: 1,
  source: { kind: 'file', fileName: '/home/person/Downloads/blocker.crx' },
  updater: { kind: 'none', reason: 'installed from a local file' },
  path: '/userData/extensions/slot/1.0.0',
  stripped: { permissions: [], optionalPermissions: [], declarativeNetRequest: undefined }
}

const factsOf = (hostPatterns: readonly string[] | undefined): ExtensionFacts => ({
  resolvedName: 'Blocker',
  resolvedDescription: undefined,
  iconDataUrl: 'data:image/png;base64,AAAA',
  manifestFacts: hostPatterns === undefined ? undefined : { hostPatterns } as unknown as ExtensionManifestFacts
})

const ALL: ExtensionPrefs['siteAccess'] = { mode: 'all', sites: [] }
const sitesOf = (...sites: string[]): ExtensionPrefs['siteAccess'] => ({ mode: 'sites', sites })

describe('the source chip', () => {
  it('names where each kind of install came from, and names the package that carried a copy an earlier build shipped unpacked', () => {
    expect(sourceChip({ ...ENTRY, source: { kind: 'store', storeId: ENTRY.id } })).toEqual({ label: 'Chrome Web Store', tone: 'plain' })
    expect(sourceChip({ ...ENTRY, source: { kind: 'file', fileName: '/a/b.zip' } })).toEqual({ label: 'From a file', tone: 'plain' })
    expect(sourceChip({ ...ENTRY, source: { kind: 'unpacked', from: '/a/folder' } })).toEqual({ label: 'Unpacked', tone: 'plain' })
    expect(sourceChip({ ...ENTRY, source: { kind: 'site', origin: 'https://carrier.example', declarationId: 'ext', crxPath: 'ext.crx', hash: 'a'.repeat(64) } })).toEqual({ label: 'From a site', tone: 'plain' })
    expect(sourceChip({ ...ENTRY, source: { kind: 'bundled', folder: 'ext', package: 'orivon.extensions', declaration: 'ext', hash: 'a'.repeat(64) } })).toEqual({ label: 'orivon.extensions', tone: 'plain' })
    expect(sourceChip({ ...ENTRY, source: { kind: 'bundled', folder: 'ext' } })).toEqual({ label: 'Built in', tone: 'plain' })
  })
})

describe('the access chip', () => {
  it('is red for every site, amber for a list of sites, and green for none, by the colours of the one risk table', () => {
    expect(accessChip(factsOf(['<all_urls>']), ALL)).toEqual({ label: 'All sites', tone: 'red' })
    expect(accessChip(factsOf(['*://*/*']), ALL)).toEqual({ label: 'All sites', tone: 'red' })
    expect(accessChip(factsOf(['*://*.com/*', '*://*.org/*', '*://*.net/*', '*://*.eth/*']), ALL)).toEqual({ label: 'All sites', tone: 'red' })
    expect(accessChip(factsOf(['https://a.example/*', 'https://b.example/*', 'https://*.c.example/*']), ALL)).toEqual({ label: '3 sites', tone: 'amber' })
    expect(accessChip(factsOf(['https://a.example/*', 'https://a.example/other/*']), ALL)).toEqual({ label: '1 site', tone: 'amber' })
    expect(accessChip(factsOf([]), ALL)).toEqual({ label: 'No sites', tone: 'green' })
  })

  it('counts the sites the person limited the extension to instead, and a limit of none is none', () => {
    expect(accessChip(factsOf(['<all_urls>']), sitesOf('a.example', 'b.example'))).toEqual({ label: '2 sites', tone: 'amber' })
    expect(accessChip(factsOf(['<all_urls>']), sitesOf('a.example', 'a.example'))).toEqual({ label: '1 site', tone: 'amber' })
    expect(accessChip(factsOf(['<all_urls>']), sitesOf())).toEqual({ label: 'No sites', tone: 'green' })
    expect(accessChip(factsOf(['<all_urls>']), { mode: 'click', sites: [] })).toEqual({ label: 'No sites', tone: 'green' })
  })

  it('counts what the extension reaches inside the person\'s list, not the list', () => {
    expect(accessChip(factsOf(['https://a.example/*']), sitesOf('a.example', 'b.example'))).toEqual({ label: '1 site', tone: 'amber' })
    expect(accessChip(factsOf([]), sitesOf('a.example'))).toEqual({ label: 'No sites', tone: 'green' })
  })

  it('does not guess when the manifest could not be read', () => {
    expect(accessChip(factsOf(undefined), ALL)).toEqual({ label: 'Unknown', tone: 'plain' })
  })
})

describe('the score chip', () => {
  it('says the level and who judged, or that nobody has', () => {
    expect(scoreChip({ level: 3, by: 'Attila' })).toEqual({ label: 'L3 (Attila)', tone: 'plain' })
    expect(scoreChip(undefined)).toEqual({ label: 'Not judged', tone: 'plain' })
  })
})

describe('the summary of an extension', () => {
  it('has the name and icon the list shows, whether it is on, and the three chips', () => {
    expect(summarizeExtension(ENTRY, factsOf(['<all_urls>']), { siteAccess: ALL })).toEqual({
      id: ENTRY.id,
      name: 'Blocker',
      iconDataUrl: 'data:image/png;base64,AAAA',
      enabled: true,
      source: { label: 'From a file', tone: 'plain' },
      access: { label: 'All sites', tone: 'red' },
      score: { label: 'Not judged', tone: 'plain' }
    })
    expect(summarizeExtension({ ...ENTRY, enabled: false, judgement: { level: 4, by: 'Attila' } }, factsOf([]), { siteAccess: ALL })).toMatchObject({
      enabled: false, access: { label: 'No sites' }, score: { label: 'L4 (Attila)' }
    })
  })

  it('is what a list row carries as its chips, read from the extension\'s own choice of sites', () => {
    const prefs = createExtensionPrefsStore(null)
    prefs.update(ENTRY.id, { siteAccess: sitesOf('a.example') })
    const deps = { prefs } as unknown as ExtensionsDomainDeps
    expect(summaryPart(ENTRY, factsOf(['<all_urls>']), deps)).toEqual({
      chips: { source: { label: 'From a file', tone: 'plain' }, access: { label: '1 site', tone: 'amber' }, score: { label: 'Not judged', tone: 'plain' } }
    })
  })

  it('reads the judgement the install question showed from the extension\'s entry, and says not judged only when the install had none', () => {
    const prefs = createExtensionPrefsStore(null)
    const deps = { prefs } as unknown as ExtensionsDomainDeps
    const carried: InstalledExtension = { ...ENTRY, source: { kind: 'site', origin: 'https://carrier.example', declarationId: 'ext', crxPath: 'ext.crx', hash: 'a'.repeat(64) }, updater: { kind: 'site' } }
    const scoreOf = (entry: InstalledExtension): unknown => (summaryPart(entry, factsOf([]), deps) as { chips: { score: unknown } }).chips.score
    expect(scoreOf({ ...carried, judgement: { level: 3, by: 'Attila' } })).toEqual({ label: 'L3 (Attila)', tone: 'plain' })
    expect(scoreOf(carried)).toEqual({ label: 'Not judged', tone: 'plain' })
    expect(scoreOf(ENTRY)).toEqual({ label: 'Not judged', tone: 'plain' })
  })
})
