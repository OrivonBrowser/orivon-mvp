// The words a person reads for what an extension may do: one line per API
// permission and one per host pattern. Shared by the install prompt, the
// permission prompt at request time and the details page, so the three never
// say different things about one permission. Pure: no electron, no I/O.

import { parse } from 'tldts'
import { splitAuthority } from './extension-host-patterns.js'

/** One line per API permission Orivon serves that deserves a warning.
 * `sidePanel` and `activeTab` have none: neither reaches anything the person
 * has not just chosen to show it. `cookies`, `clipboardRead`, `notifications`
 * and the other permissions Chrome words itself keep their wording in
 * extension-manifest.ts's API_PERMISSION_LINES. */
export const PERMISSION_WORDS: Readonly<Record<string, string>> = {
  bookmarks: 'Read and change your bookmarks',
  history: 'Read and change your browsing history',
  topSites: 'Read a list of your most visited websites',
  downloads: 'Manage your downloads',
  'downloads.open': 'Open downloaded files',
  sessions: 'Read your recently closed tabs',
  browsingData: 'Clear your browsing data',
  management: 'Manage your extensions',
  readingList: 'Read and change your reading list',
  search: 'Search with your default search engine',
  tabGroups: 'View and manage your tab groups',
  pageCapture: 'Save pages you visit',
  identity: 'Ask you to sign in to other websites',
  webRequest: 'See the requests websites make',
  tabCapture: 'Record what your tabs show and play',
  declarativeNetRequest: 'Block content on any page',
  privacy: 'Read your privacy settings'
}

/** Whether `host` is a wildcard over a whole public suffix, such as every name under `com`: as many sites as anybody
 * can register. A suffix a service hands out to its customers, and a name no registry holds, are not one. */
function coversPublicSuffix (host: string): boolean {
  if (!host.startsWith('*.')) return false
  const suffix = host.slice(2)
  const parsed = parse(suffix, { allowPrivateDomains: false })
  return parsed.isIcann === true && parsed.publicSuffix === suffix
}

/** Whether a pattern covers every site: `<all_urls>`, or any pattern whose host is a bare wildcard or a wildcard over a
 * public suffix, whatever its scheme and path. Chrome words the
 * https-only and the http-only spelling as all hosts too, so splitting the
 * access by scheme does not hide it from the install question. (A literal
 * wildcard host followed by a slash is not spelled out here: it would close
 * this comment early.) */
export function isAllSitesPattern (pattern: string): boolean {
  const { host } = splitAuthority(friendlyHost(pattern))
  return pattern === '<all_urls>' || host === '*' || coversPublicSuffix(host.toLowerCase())
}

/** A pattern's host portion for display: everything between "://" and the
 * next "/", without a port that limits nothing. Falls back to the raw pattern when it does not parse in that
 * scheme-host-path shape; display only, never used for a security decision. */
export function friendlyHost (pattern: string): string {
  const match = /^[a-zA-Z*][a-zA-Z0-9+.-]*:\/\/([^/]+)/.exec(pattern)
  const authority = match?.[1] ?? pattern
  const { host, port } = splitAuthority(authority)
  return port === '*' ? host : authority
}

/** One host pattern in words: "Read and change your data on example.com", or
 * "... on every website" for a pattern that covers any host. */
export function hostWords (pattern: string): string {
  const host = friendlyHost(pattern)
  if (isAllSitesPattern(pattern)) return 'Read and change your data on every website'
  if (host.startsWith('*.')) return `Read and change your data on ${host.slice(2)} and its subdomains`
  return `Read and change your data on ${host}`
}
