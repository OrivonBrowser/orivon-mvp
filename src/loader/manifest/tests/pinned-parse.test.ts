// A manifest pinned by an earlier build is read again by this one. Install-time strictness stays; the
// re-read drops what this build would refuse in `integrations`, `standards` and `widgets`, and says so.

import { describe, expect, it } from 'vitest'
import { effectiveHosting } from '../integrations.js'
import type { Integration } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'

const manifestWith = (fields: Record<string, unknown>): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: { fs: { quotaBytes: 1024 } }, ...fields
})

const good = { type: 'dashboard', id: 'home', name: 'Home' }
const REFUSED: readonly [string, Record<string, unknown>][] = [
  ['an empty widgets list', { widgets: [] }],
  ['an empty integrations list', { integrations: [] }],
  ['a standards field that is not a list', { standards: 'IPFS_0_1' }],
  ['more than the allowed standards, one of them malformed', { standards: ['IPFS_0_1', 'not a code'] }],
  ['a search integration over http', { integrations: [{ type: 'search', id: 'engine', name: 'Engine', url: 'http://search.example/?q=%s' }] }],
  ['an integrations field that is not a list', { integrations: { type: 'dashboard' } }]
]

describe('parseManifest(text, { pinned: true })', () => {
  it.each(REFUSED)('refuses %s when installing', (_label, fields) => {
    expect(parseManifest(manifestWith(fields)).ok).toBe(false)
    expect(parseManifest(manifestWith(fields), { pinned: false }).ok).toBe(false)
  })

  it.each(REFUSED)('reads a manifest with %s, leaves that field out and says why', (_label, fields) => {
    const result = parseManifest(manifestWith(fields), { pinned: true })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.capabilities.fs?.quotaBytes).toBe(1024)
    expect(result.manifest.widgets).toBeUndefined()
    expect(result.manifest.standards).toBeUndefined()
    expect(result.manifest.integrations).toBeUndefined()
    expect(result.ignoredIntegrations.length).toBeGreaterThan(0)
  })

  it('keeps the entries that are fine and skips the one that is not', () => {
    const search = { type: 'search', id: 'engine', name: 'Engine', url: 'http://search.example/?q=%s' }
    const result = parseManifest(manifestWith({ integrations: [good, search, { ...good, id: 'home' }] }), { pinned: true })
    expect(result.ok && result.manifest.integrations).toEqual([good])
    expect(result.ok && result.ignoredIntegrations).toHaveLength(2)
  })

  it('stays strict about everything else', () => {
    expect(parseManifest(manifestWith({ capabilities: { fs: { quotaBytes: 'big' } } }), { pinned: true }).ok).toBe(false)
    expect(parseManifest(manifestWith({ version: 'not-a-version' }), { pinned: true }).ok).toBe(false)
    expect(parseManifest('{', { pinned: true }).ok).toBe(false)
  })
})

describe('effectiveHosting', () => {
  const sha = 'a'.repeat(64)
  const declare = (declaration: unknown): Integration => declaration as Integration

  it.each([
    ['an account', { type: 'account', id: 'a', name: 'A' }, 'page'],
    ['a name resolver', { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'] }, 'page'],
    ['a web3 score', { type: 'web3-score', id: 's', name: 'S', address: 'x' }, 'data'],
    ['a catalogue', { type: 'catalogue', id: 'c', name: 'C', feed: 'x' }, 'data'],
    ['a search engine', { type: 'search', id: 'e', name: 'E', url: 'x' }, 'data'],
    ['a standard', { type: 'standard', id: 't', name: 'T', code: 'X_0_1', module: 't.json', hash: sha }, 'data'],
    ['a library', { type: 'library', id: 'l', name: 'L', library: 'lib.l@1.0.0', module: 'l.wasm', hash: sha }, 'component'],
    ['an extension', { type: 'extension', id: 'x', name: 'X', crx: 'x.crx', hash: sha }, undefined],
    ['a data gatherer with only an endpoint', { type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], endpoint: 'https://e.example/' }, 'data'],
    ['a data gatherer with a page', { type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], entry: 'g.html' }, 'page'],
    ['a data gatherer with a module', { type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], module: 'g.wasm', hash: sha }, 'page']
  ])('is the type default for %s', (_label, declaration, expected) => {
    expect(effectiveHosting(declare(declaration))).toBe(expected)
  })

  it('is what a declaration names, except for an extension, which runs as one', () => {
    expect(effectiveHosting(declare({ type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], hosting: 'component', module: 'g.wasm', hash: sha }))).toBe('component')
    expect(effectiveHosting(declare({ type: 'extension', id: 'x', name: 'X', crx: 'x.crx', hash: sha, hosting: 'page' }))).toBeUndefined()
  })
})
