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
    ['orivon://extensions', '/type/extension'],
    ['orivon://extensions/', '/type/extension'],
    ['  ORIVON://Extensions/  ', '/type/extension'],
    ['orivon://extensions/shortcuts', '/type/extension/shortcuts'],
    ['orivon://extensions/shortcuts#abc', '/type/extension/shortcuts#abc'],
    ['orivon://extensions/details?id=abc', '/type/extension/details?id=abc'],
    ['orivon://extensions/?x=1', '/type/extension/?x=1']
  ])('reads %s as the Extensions view of Integrations', (input, path) => {
    expect(parseInternalUrl(input)).toEqual({ page: 'integrations', path })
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
    expect(movedAddress('extensions', '/')).toEqual({ page: 'integrations', path: '/type/extension' })
    expect(movedAddress('extensions', '/shortcuts')).toEqual({ page: 'integrations', path: '/type/extension/shortcuts' })
    for (const name of ['history', 'integrations', 'toString', '__proto__', '']) expect(movedAddress(name, '/')).toBeNull()
  })

  it('builds the path of a place inside the Extensions view', () => {
    expect(extensionsPath()).toBe('/type/extension')
    expect(extensionsPath('/details?id=a')).toBe('/type/extension/details?id=a')
    expect(parseInternalUrl(internalUrl('integrations', extensionsPath('/shortcuts')))).toEqual({ page: 'integrations', path: '/type/extension/shortcuts' })
  })
})
