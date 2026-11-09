import { describe, expect, it } from 'vitest'
import { extensionsPath, INTERNAL_PAGES, internalUrl, isInternalPageId, MOVED_PAGES, movedAddress, parseInternalUrl } from '../internal-pages.js'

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
    for (const page of INTERNAL_PAGES) expect(parseInternalUrl(internalUrl(page))?.page).toBe(page)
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
