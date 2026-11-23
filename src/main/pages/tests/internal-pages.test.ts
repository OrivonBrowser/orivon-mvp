import { describe, expect, it } from 'vitest'
import { BUILTIN_GUI_PLACES, canonicalAddress, extensionsPath, hostOf, INTERNAL_PAGES, internalUrl, isInternalPageId, isPageHost, MOVED_PAGES, movedAddress, pageAt, parseInternalUrl } from '../internal-pages.js'
import { UBLOCK_EXTENSION_ID } from '../../integrations/builtins/extensions.js'

describe('parseInternalUrl', () => {
  it.each([
    ['orivon://settings', 'settings', '/'],
    ['orivon://settings/', 'settings', '/'],
    ['orivon://settings/privacy', 'settings', '/privacy'],
    ['  ORIVON://History/  ', 'history', '/'],
    ['orivon://settings/chains/1?x=2#top', 'settings', '/chains/1?x=2#top'],
    ['orivon://profiles', 'profiles', '/'],
    ['orivon://private', 'private', '/']
  ])('reads %s', (input, page, path) => {
    expect(parseInternalUrl(input)).toEqual({ page, path })
  })

  it.each([
    'https://settings/',
    'orivon://nope',
    'orivon://',
    'orivon://settings:8080/',
    'orivon://user@settings/',
    'orivon://user:pw@settings/',
    'orivon:settings',
    'settings',
    'javascript:orivon://settings',
    '',
    'not a url'
  ])('refuses %s', (input) => {
    expect(parseInternalUrl(input)).toBeNull()
  })

  it.each([
    ['orivon://extensions', '/integrations/type/extension'],
    ['orivon://extensions/', '/integrations/type/extension'],
    ['  ORIVON://Extensions/  ', '/integrations/type/extension'],
    ['orivon://extensions/shortcuts', '/integrations/type/extension/shortcuts'],
    ['orivon://extensions/shortcuts#abc', '/integrations/type/extension/shortcuts#abc'],
    ['orivon://extensions/details?id=abc', '/integrations/type/extension/details?id=abc'],
    ['orivon://extensions/?x=1', '/integrations/type/extension/?x=1']
  ])('reads %s as the Extensions view in the Integrations section of Settings', (input, path) => {
    expect(parseInternalUrl(input)).toEqual({ page: 'settings', path })
  })

  it.each([
    ['orivon://integrations', '/integrations'],
    ['orivon://integrations/', '/integrations'],
    ['  ORIVON://Integrations/  ', '/integrations'],
    ['orivon://integrations/type/web3-score', '/integrations/type/web3-score'],
    ['orivon://integrations/health', '/integrations/health'],
    ['orivon://integrations/loading', '/integrations/loading'],
    ['orivon://integrations/entry/builtin%3Aipfs-node', '/integrations/entry/builtin%3Aipfs-node'],
    ['orivon://integrations/type/extension/details?id=abc#top', '/integrations/type/extension/details?id=abc#top']
  ])('reads %s as the Integrations section of Settings', (input, path) => {
    expect(parseInternalUrl(input)).toEqual({ page: 'settings', path })
  })

  it.each(['orivon://extensions:8080/', 'orivon://user@extensions/', 'https://extensions/', 'orivon://extension/', 'orivon://constructor/'])('does not move %s', (input) => {
    expect(parseInternalUrl(input)).toBeNull()
  })

  it('names every page it can parse', () => {
    // The package page has no root of its own: a package's name is its place.
    for (const page of INTERNAL_PAGES) expect(parseInternalUrl(internalUrl(page, page === 'package-gui' ? '/GUI/com.example.app' : '/'))?.page).toBe(page)
  })
})

describe('the package page, orivon://integrations/GUI/<name>', () => {
  it.each([
    ['orivon://integrations/GUI/com.example.app', '/GUI/com.example.app'],
    ['orivon://integrations/GUI/com.example.app/', '/GUI/com.example.app'],
    ['  ORIVON://Integrations/gui/com.example.app  ', '/GUI/com.example.app'],
    ['orivon://integrations/GUI/com.example.app?x=1#top', '/GUI/com.example.app'],
    ['orivon://integrations/GUI/Not%20A%20Name', '/GUI/Not%20A%20Name'],
    ['orivon://integrations/GUI/org.example..bad', '/GUI/org.example..bad']
  ])('reads %s as the page of the name it carries, whatever the name is', (input, path) => {
    expect(parseInternalUrl(input)).toEqual({ page: 'package-gui', path })
  })

  it.each([
    ['orivon://integrations/GUI', '/integrations/GUI'],
    ['orivon://integrations/GUI/', '/integrations/GUI/'],
    ['orivon://integrations/GUI/a/b', '/integrations/GUI/a/b'],
    ['orivon://integrations/GUIDE/a', '/integrations/GUIDE/a'],
    ['orivon://integrations/type/web3-score', '/integrations/type/web3-score'],
    ['orivon://integrations/health', '/integrations/health']
  ])('leaves %s to Settings, as every other place under integrations is', (input, path) => {
    expect(parseInternalUrl(input)).toEqual({ page: 'settings', path })
  })

  it('is the same place for every caller: the moved-name lookup an alias is answered with, and the address a page\'s link carries', () => {
    for (const [rest, expected] of [
      ['/GUI/com.example.app', { page: 'package-gui', path: '/GUI/com.example.app' }],
      ['/GUI/com.example.app?x=1#top', { page: 'package-gui', path: '/GUI/com.example.app' }],
      ['/GUI/orivon.wallet', { page: 'wallet', path: '/' }],
      ['/GUI/orivon.agent', { page: 'settings', path: '/integrations/type/ai-agent' }],
      ['/GUI/a/b', { page: 'settings', path: '/integrations/GUI/a/b' }],
      ['/GUI', { page: 'settings', path: '/integrations/GUI' }],
      ['/health', { page: 'settings', path: '/integrations/health' }]
    ] as const) {
      expect(movedAddress('integrations', rest), rest).toEqual(expected)
      expect(parseInternalUrl(`orivon://integrations${rest}`), rest).toEqual(expected)
    }
    expect(movedAddress('extensions', '/GUI/com.example.app')).toEqual({ page: 'settings', path: '/integrations/type/extension/GUI/com.example.app' })
  })

  it('refuses the page by its own id, which is no address, and an address with a port or a user', () => {
    for (const input of ['orivon://package-gui/', 'orivon://package-gui/GUI/com.example.app', 'orivon://integrations:80/GUI/a.b', 'orivon://user@integrations/GUI/a.b']) expect(parseInternalUrl(input)).toBeNull()
  })

  it('opens a built-in package whose page the browser already has as that page', () => {
    expect(parseInternalUrl('orivon://integrations/GUI/orivon.wallet')).toEqual({ page: 'wallet', path: '/' })
    expect(parseInternalUrl('orivon://integrations/GUI/orivon.agent')).toEqual({ page: 'settings', path: '/integrations/type/ai-agent' })
    expect(BUILTIN_GUI_PLACES['orivon.ublock']?.path).toBe(`/integrations/type/extension/details?id=${UBLOCK_EXTENSION_ID}`)
    // The two built-in packages whose page is drawn here are not in the table.
    for (const name of ['orivon.ipfs', 'orivon.swarm']) expect(parseInternalUrl(`orivon://integrations/GUI/${name}`)).toEqual({ page: 'package-gui', path: `/GUI/${name}` })
  })

  it('is served at the host integrations under /GUI and nowhere else, and its assets under the same host', () => {
    expect(hostOf('package-gui')).toBe('integrations')
    expect(hostOf('settings')).toBe('settings')
    expect(pageAt('integrations', '/GUI/a.b')).toBe('package-gui')
    expect(pageAt('integrations', '/gui')).toBe('package-gui')
    for (const path of ['/', '/type/extension', '/GUIDE', '/x/GUI/a']) expect(pageAt('integrations', path)).toBeUndefined()
    expect(pageAt('settings', '/anything')).toBe('settings')
    expect(pageAt('package-gui', '/GUI/a.b')).toBeUndefined()
    expect(isPageHost('integrations')).toBe(true)
    expect(isPageHost('package-gui')).toBe(false)
    expect(isPageHost('history')).toBe(true)
    for (const host of ['extensions', 'nope', '']) expect(isPageHost(host)).toBe(false)
  })

  it('builds the address of the page from its place, and gives any other place the page\'s root', () => {
    expect(internalUrl('package-gui', '/GUI/com.example.app')).toBe('orivon://integrations/GUI/com.example.app')
    expect(internalUrl('package-gui', '/anything')).toBe('orivon://integrations/GUI/')
    expect(internalUrl('package-gui')).toBe('orivon://integrations/GUI/')
  })

  it('answers a page asked for by the name of a built-in package as the page that package already has', () => {
    expect(canonicalAddress('package-gui', '/GUI/orivon.wallet')).toEqual({ page: 'wallet', path: '/' })
    expect(canonicalAddress('package-gui', '/GUI/com.example.app')).toEqual({ page: 'package-gui', path: '/GUI/com.example.app' })
    expect(canonicalAddress('settings', '/privacy')).toEqual({ page: 'settings', path: '/privacy' })
  })
})

describe('internalUrl', () => {
  it('builds the address of a page and of a place inside it', () => {
    expect(internalUrl('settings')).toBe('orivon://settings/')
    expect(internalUrl('settings', '/privacy')).toBe('orivon://settings/privacy')
    expect(internalUrl('settings', 'privacy')).toBe('orivon://settings/privacy')
  })
})

describe('isInternalPageId', () => {
  it('accepts a page and nothing else', () => {
    expect(isInternalPageId('history')).toBe(true)
    for (const value of ['', 'History', 'toString', '__proto__', 5, null, undefined]) expect(isInternalPageId(value)).toBe(false)
  })
})

describe('MOVED_PAGES', () => {
  it('names no page that still exists, and a place of a page that does', () => {
    for (const [name, place] of Object.entries(MOVED_PAGES)) {
      expect(isInternalPageId(name)).toBe(false)
      expect(isInternalPageId(place.page)).toBe(true)
      expect(place.path.startsWith('/')).toBe(true)
    }
  })

  it('answers a moved name as the place under its new page, and any other name with nothing', () => {
    expect(movedAddress('extensions', '/')).toEqual({ page: 'settings', path: '/integrations/type/extension' })
    expect(movedAddress('extensions', '/shortcuts')).toEqual({ page: 'settings', path: '/integrations/type/extension/shortcuts' })
    expect(movedAddress('integrations', '/')).toEqual({ page: 'settings', path: '/integrations' })
    expect(movedAddress('integrations', '/health')).toEqual({ page: 'settings', path: '/integrations/health' })
    for (const name of ['history', 'settings', 'toString', '__proto__', '']) expect(movedAddress(name, '/')).toBeNull()
  })

  it('builds the path of a place inside the Extensions view', () => {
    expect(extensionsPath()).toBe('/integrations/type/extension')
    expect(extensionsPath('/details?id=a')).toBe('/integrations/type/extension/details?id=a')
    expect(parseInternalUrl(internalUrl('settings', extensionsPath('/shortcuts')))).toEqual({ page: 'settings', path: '/integrations/type/extension/shortcuts' })
  })
})
