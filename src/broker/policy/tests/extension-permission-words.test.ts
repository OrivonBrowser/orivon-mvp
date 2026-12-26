import { describe, expect, it } from 'vitest'
import { PERMISSION_WORDS, friendlyHost, hostWords, isAllSitesPattern } from '../extension-permission-words.js'
import { readExtensionManifest, updateRequiresConsent, type ExtensionManifestFacts } from '../extension-manifest.js'
import { describeExtensionInstall } from '../extension-install-description.js'

function facts (permissions: string[], hosts: string[] = []): ExtensionManifestFacts {
  const result = readExtensionManifest({ manifest_version: 3, name: 'X', version: '1.0.0', permissions, host_permissions: hosts })
  if (!result.ok) throw new Error(result.reason)
  return result.facts
}

describe('PERMISSION_WORDS', () => {
  it('words every permission this packet serves, and nothing for sidePanel or activeTab', () => {
    expect(PERMISSION_WORDS.bookmarks).toBe('Read and change your bookmarks')
    expect(PERMISSION_WORDS.history).toBe('Read and change your browsing history')
    expect(PERMISSION_WORDS.topSites).toBe('Read a list of your most visited websites')
    expect(PERMISSION_WORDS.downloads).toBe('Manage your downloads')
    expect(PERMISSION_WORDS['downloads.open']).toBe('Open downloaded files')
    expect(PERMISSION_WORDS.sessions).toBe('Read your recently closed tabs')
    expect(PERMISSION_WORDS.browsingData).toBe('Clear your browsing data')
    expect(PERMISSION_WORDS.management).toBe('Manage your extensions')
    expect(PERMISSION_WORDS.readingList).toBe('Read and change your reading list')
    expect(PERMISSION_WORDS.search).toBe('Search with your default search engine')
    expect(PERMISSION_WORDS.tabGroups).toBe('View and manage your tab groups')
    expect(PERMISSION_WORDS.pageCapture).toBe('Save pages you visit')
    expect(PERMISSION_WORDS.identity).toBe('Ask you to sign in to other websites')
    expect(PERMISSION_WORDS.webRequest).toBe('See the requests websites make')
    expect(PERMISSION_WORDS.privacy).toBe('Read your privacy settings')
    expect('sidePanel' in PERMISSION_WORDS).toBe(false)
    expect('activeTab' in PERMISSION_WORDS).toBe(false)
  })

  it('has no empty line', () => {
    for (const line of Object.values(PERMISSION_WORDS)) expect(line.trim()).not.toBe('')
  })
})

describe('hostWords', () => {
  it('words a single host', () => {
    expect(hostWords('https://example.com/*')).toBe('Read and change your data on example.com')
    expect(hostWords('*://example.com:8080/path')).toBe('Read and change your data on example.com:8080')
  })

  it('says every website for a pattern that covers any host', () => {
    expect(hostWords('<all_urls>')).toBe('Read and change your data on every website')
    expect(hostWords('*://*/*')).toBe('Read and change your data on every website')
    expect(hostWords('https://*/*')).toBe('Read and change your data on every website')
  })

  it('names the subdomains a wildcard host covers', () => {
    expect(hostWords('*://*.example.com/*')).toBe('Read and change your data on example.com and its subdomains')
  })

  it('falls back to the raw text for something that is not a pattern', () => {
    expect(hostWords('nonsense')).toBe('Read and change your data on nonsense')
  })
})

describe('the helpers describeHostAccess shares', () => {
  it('knows <all_urls> and every pattern whose host is a wildcard, whatever its scheme, and nothing narrower', () => {
    for (const pattern of ['<all_urls>', '*://*/*', 'http://*/*', 'https://*/*', 'https://*/foo*', '*://*/', 'ftp://*/*']) {
      expect(isAllSitesPattern(pattern), pattern).toBe(true)
    }
    for (const pattern of ['https://*.example.com/*', 'https://example.com/*', 'http://localhost/*', 'file:///*']) {
      expect(isAllSitesPattern(pattern), pattern).toBe(false)
    }
    expect(friendlyHost('https://a.example/x')).toBe('a.example')
  })

  it('knows a wildcard over a whole top-level or public-suffix name as every site, and one over a single registrable name as not', () => {
    for (const pattern of ['*://*.com/*', '*://*.eth/*', 'https://*.co.uk/*', 'http://*.COM/*', '*://*.org/']) {
      expect(isAllSitesPattern(pattern), pattern).toBe(true)
    }
    for (const pattern of ['*://*.example.com/*', 'https://*.example.co.uk/*', '*://*.vitalik.eth/*', 'https://vitalik.eth/*', 'https://com/*', '*://*.sub.example.com/*']) {
      expect(isAllSitesPattern(pattern), pattern).toBe(false)
    }
  })

  it('words a wildcard over a top-level name as every website', () => {
    expect(hostWords('*://*.com/*')).toBe('Read and change your data on every website')
    expect(hostWords('*://*.eth/*')).toBe('Read and change your data on every website')
    expect(hostWords('*://*.vitalik.eth/*')).toBe('Read and change your data on vitalik.eth and its subdomains')
  })

  it('counts a wildcard over a public suffix as every site, and one over a registrable domain or a local name as that only', () => {
    for (const pattern of ['*://*.com/*', 'https://*.co.uk/*', '*://*.org:443/*']) {
      expect(isAllSitesPattern(pattern), pattern).toBe(true)
      expect(hostWords(pattern), pattern).toBe('Read and change your data on every website')
    }
    for (const pattern of ['*://*.example.co.uk/*', 'https://*.github.io/*', 'http://*.localhost/*', 'http://*.local/*', 'https://com/*']) {
      expect(isAllSitesPattern(pattern), pattern).toBe(false)
    }
  })
})

describe('describeExtensionInstall reads PERMISSION_WORDS', () => {
  it('adds a line for each new API permission, once, and keeps the older lines unchanged', () => {
    const detail = describeExtensionInstall(facts(['history', 'topSites', 'downloads', 'downloads.open', 'sidePanel', 'activeTab', 'management', 'privacy']), 'store').rows?.permissions ?? []
    expect(detail).toContain('Read and change your browsing history')
    expect(detail).toContain('Read a list of your most visited websites')
    expect(detail).toContain('Open downloaded files')
    expect(detail.filter((line) => line === 'Manage your downloads')).toHaveLength(1)
    expect(detail).toContain('Manage your apps, extensions, and themes')
    expect(detail).toContain('Change your privacy-related settings')
    expect(detail.some((line) => /side panel|active tab/i.test(line))).toBe(false)
  })

  it('shows nothing for an extension asking for no warned permission', () => {
    expect(describeExtensionInstall(facts(['storage', 'alarms', 'sidePanel']), 'file').rows?.permissions).toEqual([])
  })
})

describe('updateRequiresConsent with the new words', () => {
  it('asks again when an update adds history, but not when it adds a permission with no warning', () => {
    expect(updateRequiresConsent(facts(['storage']), facts(['storage', 'history']))).toBe(true)
    expect(updateRequiresConsent(facts(['storage']), facts(['storage', 'sidePanel']))).toBe(false)
    expect(updateRequiresConsent(facts(['history']), facts(['history']))).toBe(false)
  })
})

describe('a port in a host pattern', () => {
  it.each(['https://*:443/*', '*://*:*/*', 'http://*:8080/*'])('words %s as every site', (pattern) => {
    expect(isAllSitesPattern(pattern)).toBe(true)
    expect(hostWords(pattern)).toBe('Read and change your data on every website')
  })

  it('keeps a named port beside the site it limits, and drops a wildcard one', () => {
    expect(friendlyHost('http://localhost:3000/*')).toBe('localhost:3000')
    expect(friendlyHost('https://a.example:*/*')).toBe('a.example')
  })
})

describe('an update that adds capture or network rules', () => {
  it.each(['tabCapture', 'declarativeNetRequest'])('asks again for %s', (name) => {
    expect(updateRequiresConsent(facts(['storage']), facts(['storage', name]))).toBe(true)
  })
})
