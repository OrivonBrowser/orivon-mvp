import { describe, expect, it } from 'vitest'
import { aliasToInternal, viewSourceTarget } from '../internal-aliases.js'
import { parseInternalUrl } from '../internal-pages.js'

describe('aliasToInternal', () => {
  it.each([
    ['about:version', 'about', '/'],
    ['about:about', 'about', '/'],
    ['about:gpu', 'about', '/gpu'],
    ['chrome://version', 'about', '/'],
    ['chrome://gpu', 'about', '/gpu'],
    ['chrome://about', 'about', '/'],
    ['chrome://task-manager', 'tasks', '/'],
    ['about:task-manager', 'tasks', '/'],
    ['about:settings', 'settings', '/'],
    ['chrome://history', 'history', '/'],
    ['chrome://extensions/', 'settings', '/integrations/type/extension'],
    ['chrome://extensions', 'settings', '/integrations/type/extension'],
    ['about:extensions', 'settings', '/integrations/type/extension'],
    ['CHROME://Extensions/Shortcuts', 'settings', '/integrations/type/extension/shortcuts'],
    ['chrome://integrations', 'settings', '/integrations'],
    ['about:integrations', 'settings', '/integrations'],
    ['chrome://integrations/type/web3-score', 'settings', '/integrations/type/web3-score'],
    ['chrome://settings/search', 'settings', '/search'],
    ['about:tasks', 'tasks', '/']
  ])('reads %s as orivon://%s%s', (input, page, path) => {
    expect(aliasToInternal(input)).toEqual({ page, path })
  })

  it.each([
    ['orvint://GUI/orivon.ipfs', 'orivon.ipfs'],
    ['orvint://gui/com.example.prices/', 'com.example.prices'],
    ['  ORVINT://Gui/orivon.swarm  ', 'orivon.swarm']
  ])('reads a typed %s as the GUI page of the package, as orivon://integrations/GUI/%s is read', (input, name) => {
    expect(aliasToInternal(input)).toEqual({ page: 'settings', path: `/integrations/GUI/${name}` })
    expect(parseInternalUrl(`orivon://integrations/GUI/${name}`)).toEqual(aliasToInternal(input))
  })

  it.each([
    'orvint://settings', 'orvint://GUI', 'orvint://GUI/', 'orvint://GUI/../x', 'orvint://GUI/a.b?x=1', 'orvint://GUI/a.b#x',
    'orvint://GUI/%6Frivon.ipfs', 'orvint://GUI/orivon.ipfs/x', 'orvint://GUI/Orivon.Ipfs', 'orvint://GUI/ipfs', 'orvint:GUI/orivon.ipfs',
    'orvint://history', 'orvint://integrations/GUI/orivon.ipfs', 'orvints://GUI/orivon.ipfs', 'orvint://GUI/orivon.ipfs\n/x'
  ])('leaves a typed %j to behave as it did: only the one link is a door', (input) => {
    expect(aliasToInternal(input)).toBeNull()
  })

  it('ignores capitals and surrounding space', () => {
    expect(aliasToInternal('  About:Version ')).toEqual({ page: 'about', path: '/' })
    expect(aliasToInternal('CHROME://GPU')).toEqual({ page: 'about', path: '/gpu' })
  })

  it.each([
    'about:blank',
    'about:',
    'about://version',
    'chrome://',
    'chrome://private',
    'about:private',
    'chrome://evil.example',
    'chrome://version?x=1',
    'chrome://gpu#top',
    'about:version?x=1',
    'chrome://gpu/extra',
    'chrome://version/x',
    'chrome://settings/../history',
    'chrome://settings//x',
    'chrome://settings/a b',
    'chrome://no-such-page',
    'chrome-extension://abc/page.html',
    'chrome:version',
    'orivon://version',
    'https://version.example/',
    'javascript:alert(1)',
    'version',
    ''
  ])('leaves %j to behave as it did', (input) => {
    expect(aliasToInternal(input)).toBeNull()
  })
})

describe('viewSourceTarget', () => {
  it('returns the web address after view-source:', () => {
    expect(viewSourceTarget('view-source:https://a.example/')).toBe('https://a.example/')
    expect(viewSourceTarget('  VIEW-SOURCE: http://a.example/x?y=1 ')).toBe('http://a.example/x?y=1')
  })

  it.each([
    'view-source:javascript:1',
    'view-source:file:///etc/passwd',
    'view-source:data:text/html,x',
    'view-source:about:blank',
    'view-source:view-source:https://a.example/',
    'view-source:',
    'view-source:example.com',
    'https://a.example/',
    'not view-source:https://a.example/'
  ])('gives nothing for %j, so it stays a search or stays refused', (input) => {
    expect(viewSourceTarget(input)).toBeNull()
  })
})
