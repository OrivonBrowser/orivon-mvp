import { describe, expect, it } from 'vitest'
import { childGoneLine, childProcessName, INTEGRATION_HOST_PROCESS, isOrdinaryEnd, pageEnd, preloadLine, processName, rendererEnd, rendererGoneLine, rendererLine, shellPageName } from '../shell-console.js'

describe('shellPageName', () => {
  it('names an orivon:// page, an entry of the built shell and the dev server\'s entries', () => {
    expect(shellPageName('orivon://settings/privacy', undefined)).toBe('settings')
    expect(shellPageName('orivon-shell://renderer/index.html', undefined)).toBe('chrome')
    expect(shellPageName('orivon-shell://renderer/overlay/index.html', undefined)).toBe('overlay')
    expect(shellPageName('http://localhost:5173/split-frame/index.html', 'http://localhost:5173')).toBe('split-frame')
  })

  it('is undefined for a website, an app, another host of the shell scheme and the dev server when none runs', () => {
    expect(shellPageName('https://example.org/overlay/', undefined)).toBeUndefined()
    expect(shellPageName('https://abc.eth/', 'http://localhost:5173')).toBeUndefined()
    expect(shellPageName('orivon-shell://other/x', undefined)).toBeUndefined()
    expect(shellPageName('http://localhost:5173/x', undefined)).toBeUndefined()
    expect(shellPageName('not a url', undefined)).toBeUndefined()
    expect(shellPageName('about:blank', undefined)).toBeUndefined()
  })
})

describe('rendererLine', () => {
  it('keeps warnings and errors with the page and the source', () => {
    expect(rendererLine('error', 'overlay', 'boom', 'orivon-shell://renderer/overlay/page.ts', 12)).toEqual({ level: 'error', text: '[renderer:overlay] boom (overlay/page.ts:12)' })
    expect(rendererLine('warning', 'settings', 'hmm', '', 0)).toEqual({ level: 'warn', text: '[renderer:settings] hmm' })
  })

  it('drops the routine levels', () => {
    expect(rendererLine('info', 'x', 'a', '', 0)).toBeUndefined()
    expect(rendererLine('debug', 'x', 'a', '', 0)).toBeUndefined()
  })
})

describe('processName', () => {
  const base = { internalPage: undefined, isTab: false, url: '', devOrigin: undefined }
  it('names the kind of page that died', () => {
    expect(processName({ ...base, internalPage: 'settings' })).toBe('page:settings')
    expect(processName({ ...base, isTab: true, url: 'https://a.org/' })).toBe('tab')
    expect(processName({ ...base, url: 'chrome-extension://abc/background.html' })).toBe('extension')
    expect(processName({ ...base, url: 'https://abc.eth/.well-known/orivon/child-host' })).toBe('app-host')
    expect(processName({ ...base, url: 'orivon-shell://renderer/overlay/index.html' })).toBe('shell')
    expect(processName({ ...base, url: 'https://elsewhere.org/' })).toBe('tab')
  })

  it('names a page the browser holds as an integration host by that record before anything its address or kind says, so a crash of a host that keeps a seed is never read as a tab\'s or a page\'s and given a dump to offer', () => {
    const host = { ...base, integrationHost: true }
    expect(processName(host)).toBe(INTEGRATION_HOST_PROCESS)
    expect(processName({ ...host, isTab: true, url: 'https://shop.example.org/' })).toBe(INTEGRATION_HOST_PROCESS)
    expect(processName({ ...host, internalPage: 'settings' })).toBe(INTEGRATION_HOST_PROCESS)
    expect(processName({ ...host, url: 'chrome-extension://abc/background.html' })).toBe(INTEGRATION_HOST_PROCESS)
    expect(processName({ ...host, url: 'https://abc.eth/.well-known/orivon/child-host' })).toBe(INTEGRATION_HOST_PROCESS)
    expect(processName({ ...base, integrationHost: false, url: 'https://elsewhere.org/' })).toBe('tab')
  })

  it('names the hidden page an integration runs in by what it is, whatever its address', () => {
    expect(processName({ ...base, integrationHost: true, url: 'https://site.example/node.html' })).toBe('integration-host')
  })
})

describe('childProcessName', () => {
  it('names a utility process by its service', () => {
    expect(childProcessName({ type: 'GPU', serviceName: undefined, name: undefined })).toBe('GPU')
    expect(childProcessName({ type: 'Utility', serviceName: 'network.mojom.NetworkService', name: 'Network Service' })).toBe('Utility:network.mojom.NetworkService')
    expect(childProcessName({ type: 'Utility', serviceName: undefined, name: 'Audio Service' })).toBe('Utility:Audio Service')
    expect(childProcessName({ type: 'Utility', serviceName: undefined, name: undefined })).toBe('Utility')
  })
})

describe('isOrdinaryEnd', () => {
  it('is true for a clean exit of either kind', () => {
    expect(isOrdinaryEnd('renderer', 'clean-exit', false)).toBe(true)
    expect(isOrdinaryEnd('child', 'clean-exit', false)).toBe(true)
  })

  it('is true for a utility process Orivon killed itself, and for a memory eviction of either kind', () => {
    expect(isOrdinaryEnd('child', 'killed', false)).toBe(true)
    expect(isOrdinaryEnd('child', 'memory-eviction', false)).toBe(true)
    expect(isOrdinaryEnd('renderer', 'memory-eviction', false)).toBe(true)
  })

  it('keeps a renderer that was killed, which the operating system may have done, unless the browser is quitting', () => {
    expect(isOrdinaryEnd('renderer', 'killed', false)).toBe(false)
    expect(isOrdinaryEnd('renderer', 'killed', true)).toBe(true)
  })

  it('keeps a network service that was killed, which Orivon never does itself, unless the browser is quitting', () => {
    expect(isOrdinaryEnd('network-service', 'killed', false)).toBe(false)
    expect(isOrdinaryEnd('network-service', 'killed', true)).toBe(true)
    expect(isOrdinaryEnd('network-service', 'clean-exit', false)).toBe(true)
  })

  it('keeps the crashes', () => {
    for (const reason of ['crashed', 'oom', 'launch-failed', 'integrity-failure', 'abnormal-exit']) {
      expect(isOrdinaryEnd('renderer', reason, true)).toBe(false)
      expect(isOrdinaryEnd('child', reason, true)).toBe(false)
    }
  })
})

describe('rendererGoneLine', () => {
  it('names a website\'s or an extension\'s page by its origin only', () => {
    expect(rendererGoneLine('tab', 'crashed', 11, 'https://example.org/inbox?token=s3cret#f')).toBe('[orivon][renderer] the tab process ended: crashed (exit code 11) on https://example.org')
    expect(rendererGoneLine('extension', 'oom', -2, 'chrome-extension://abc/background.html')).toBe('[orivon][renderer] the extension process ended: oom (exit code -2) on chrome-extension://abc')
  })

  it('names no address for the shell\'s own pages, which the name already says', () => {
    expect(rendererGoneLine('page:settings', 'crashed', 5, 'orivon://settings/privacy')).toBe('[orivon][renderer] the page:settings process ended: crashed (exit code 5)')
    expect(rendererGoneLine('shell', 'killed', 9, 'orivon-shell://renderer/index.html')).not.toContain('orivon-shell')
  })

  it('leaves the address out when the page had none', () => {
    expect(rendererGoneLine('tab', 'launch-failed', 1, '')).toBe('[orivon][renderer] the tab process ended: launch-failed (exit code 1)')
  })
})

describe('childGoneLine', () => {
  it('gives the type, the reason and the exit code, and the service and name when there are any', () => {
    expect(childGoneLine({ type: 'GPU', serviceName: undefined, name: undefined, reason: 'crashed', exitCode: 139 })).toBe('[orivon][child] a process ended: type GPU, reason crashed, exit code 139')
    expect(childGoneLine({ type: 'Utility', serviceName: 'network.mojom.NetworkService', name: 'Network Service', reason: 'oom', exitCode: -1 })).toBe('[orivon][child] a process ended: type Utility, service network.mojom.NetworkService, name Network Service, reason oom, exit code -1')
  })
})

describe('preloadLine', () => {
  it('names the page and the preload by its folder and file, and cuts the stack to its top', () => {
    const error = new Error('boom')
    error.stack = ['Error: boom', '    at a', '    at b', '    at c', '    at d', '    at e', '    at f'].join('\n')
    const line = preloadLine('overlay', 'C:\\Program Files\\Orivon\\out\\preload\\overlay.js', error)
    expect(line.split('\n')).toEqual(['[renderer:overlay] its preload threw (preload/overlay.js): Error: boom', '    at a', '    at b', '    at c', '    at d'])
  })

  it('takes the message of a thrown value that is not an error', () => {
    expect(preloadLine('x', '/p/q.js', 'plain text')).toBe('[renderer:x] its preload threw (p/q.js): plain text')
  })
})

describe('rendererEnd', () => {
  const crashed = { reason: 'crashed', quitting: false, destroyed: false, endedOnPurpose: false, integrationHost: false }

  it('records a page that crashed, and says nothing of an ordinary end', () => {
    expect(rendererEnd(crashed)).toBe('record')
    expect(rendererEnd({ ...crashed, integrationHost: true })).toBe('record')
    expect(rendererEnd({ ...crashed, reason: 'clean-exit', integrationHost: true })).toBe('ignore')
    expect(rendererEnd({ ...crashed, reason: 'killed', quitting: true, integrationHost: true })).toBe('ignore')
  })

  it('records nothing of a page already destroyed or ended on purpose, but notes the end of an integration host, whose dump a forced crash writes', () => {
    for (const ended of [{ destroyed: true }, { endedOnPurpose: true }]) {
      expect(rendererEnd({ ...crashed, ...ended })).toBe('ignore')
      expect(rendererEnd({ ...crashed, ...ended, integrationHost: true })).toBe('host-end')
    }
  })
})

describe('pageEnd', () => {
  const base = { internalPage: undefined, isTab: false, devOrigin: undefined }
  const host = { ...base, integrationHost: true, url: 'https://site.example/node.html' }

  it('tells a crashed host page by its name alone: no address in the line, none in the record, in a session of either kind', () => {
    for (const privateSession of [false, true]) {
      const end = pageEnd(host, 'crashed', 5, privateSession)
      expect(end.name).toBe('integration-host')
      expect(end.line).toBe('[orivon][renderer] the integration-host process ended: crashed (exit code 5)')
      expect(end.page).toBeUndefined()
    }
  })

  it('keeps a tab\'s origin in the line and its address in the record, except in a private session, where its log and its record name none', () => {
    const tab = { ...base, isTab: true, url: 'https://example.org/inbox' }
    expect(pageEnd(tab, 'crashed', 11, false)).toEqual({ name: 'tab', line: '[orivon][renderer] the tab process ended: crashed (exit code 11) on https://example.org', page: 'https://example.org/inbox' })
    expect(pageEnd(tab, 'crashed', 11, true)).toEqual({ name: 'tab', line: '[orivon][renderer] the tab process ended: crashed (exit code 11)', page: undefined })
  })

  it('keeps no address for the shell\'s own pages', () => {
    expect(pageEnd({ ...base, url: 'orivon-shell://renderer/index.html' }, 'crashed', 1, false).page).toBeUndefined()
  })
})
