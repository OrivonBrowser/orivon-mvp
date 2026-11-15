import { describe, expect, it } from 'vitest'
import { environmentReader, environmentSetsManualProxy, environmentSetsProxy, environmentSettings } from '../read-environment.js'

const PAC = 'http://127.0.0.1:8123/proxy.pac'

describe('the environment\'s auto_proxy', () => {
  it('is a script when it holds an address, as the address stands', () => {
    expect(environmentSettings({ auto_proxy: PAC })).toEqual({ kind: 'script', url: PAC })
    expect(environmentSettings({ auto_proxy: 'HTTPS://wpad.test/proxy.pac?x=1' })).toEqual({ kind: 'script', url: 'HTTPS://wpad.test/proxy.pac?x=1' })
    expect(environmentSettings({ auto_proxy: `  ${PAC}  ` })).toEqual({ kind: 'script', url: `  ${PAC}  ` })
  })

  it('is automatic detection when it is set and empty, and then beats the manual variables beside it', () => {
    expect(environmentSettings({ auto_proxy: '' })).toEqual({ kind: 'detect' })
    expect(environmentSettings({ auto_proxy: '', http_proxy: 'http://127.0.0.1:7777' })).toEqual({ kind: 'detect' })
  })

  it('is no proxy when what it holds is not an address: a path, an address with no scheme, white space', () => {
    for (const value of ['/etc/proxy.pac', '127.0.0.1:8123/proxy.pac', 'not a url', '   ']) {
      expect(environmentSettings({ auto_proxy: value }), JSON.stringify(value)).toEqual({ kind: 'none' })
    }
  })

  it('is read in lower case first, then in upper case, and an empty lower case one shadows the upper case one', () => {
    expect(environmentSettings({ AUTO_PROXY: PAC })).toEqual({ kind: 'script', url: PAC })
    expect(environmentSettings({ auto_proxy: PAC, AUTO_PROXY: 'http://other.test/proxy.pac' })).toEqual({ kind: 'script', url: PAC })
    expect(environmentSettings({ auto_proxy: '', AUTO_PROXY: PAC })).toEqual({ kind: 'detect' })
  })

  it('wins over the manual variables and ignores no_proxy, so nothing but the mirror keeps a name off the script\'s proxy', () => {
    const env = { auto_proxy: PAC, http_proxy: 'http://127.0.0.1:7777', https_proxy: 'http://127.0.0.1:7777', all_proxy: 'http://127.0.0.1:7777', no_proxy: '.eth' }
    expect(environmentSettings(env)).toEqual({ kind: 'script', url: PAC })
  })

  it('is no proxy when no variable Chromium reads is set, and no_proxy alone changes nothing', () => {
    expect(environmentSettings({})).toEqual({ kind: 'none' })
    expect(environmentSettings({ auto_proxy: undefined })).toEqual({ kind: 'none' })
    expect(environmentSettings({ no_proxy: '.eth', PATH: '/usr/bin' })).toEqual({ kind: 'none' })
    expect(environmentSettings({ SOCKS_VERSION: '4', socks_server: 'h:1' })).toEqual({ kind: 'none' })
  })
})

describe('the manual variables of the environment', () => {
  const MANUAL = ['all_proxy', 'http_proxy', 'https_proxy', 'ftp_proxy', 'socks_proxy', 'SOCKS_SERVER']

  it.each(MANUAL)('make %s a manual proxy the mirror does not copy, in the case it is written in and in upper case', (name) => {
    expect(environmentSettings({ [name]: 'http://127.0.0.1:7777' })).toEqual({ kind: 'unsupported' })
    expect(environmentSettings({ [name.toUpperCase()]: 'http://127.0.0.1:7777' })).toEqual({ kind: 'unsupported' })
    expect(environmentSettings({ [name]: 'http://127.0.0.1:7777', no_proxy: '.eth' })).toEqual({ kind: 'unsupported' })
  })

  it('leave a variable that is set and empty, or only white space, as the nothing Chromium takes it for', () => {
    for (const name of MANUAL) for (const value of ['', '  ']) expect(environmentSettings({ [name]: value }), `${name}=${JSON.stringify(value)}`).toEqual({ kind: 'none' })
  })

  it('are shadowed by an empty lower case spelling, as Chromium reads the lower case one first', () => {
    expect(environmentSettings({ http_proxy: '', HTTP_PROXY: 'http://127.0.0.1:7777' })).toEqual({ kind: 'none' })
  })

  it('say what sets a proxy in the environment: the manual ones, and auto_proxy even when it is empty', () => {
    expect(environmentSetsManualProxy({ http_proxy: 'http://127.0.0.1:7777' })).toBe(true)
    expect(environmentSetsManualProxy({ auto_proxy: 'http://wpad.test/proxy.pac' })).toBe(false)
    expect(environmentSetsProxy({ auto_proxy: '' })).toBe(true)
    expect(environmentSetsProxy({ HTTPS_PROXY: 'h:1' })).toBe(true)
    expect(environmentSetsProxy({ no_proxy: '.eth' })).toBe(false)
    expect(environmentSetsProxy({})).toBe(false)
  })
})

describe('the reader of the environment\'s auto_proxy', () => {
  it('gives the same settings every time it is asked', async () => {
    const read = environmentReader({ auto_proxy: PAC })
    expect(await read()).toEqual({ kind: 'script', url: PAC })
    expect(await read()).toEqual({ kind: 'script', url: PAC })
  })

  it('exists for an environment with no proxy variable, which reads as no proxy, and for a manual one, which reads as unsupported', async () => {
    expect(await environmentReader({})()).toEqual({ kind: 'none' })
    expect(await environmentReader({ http_proxy: 'http://127.0.0.1:7777' })()).toEqual({ kind: 'unsupported' })
  })

  it('does not look at the environment again after it was made', async () => {
    const env: Record<string, string | undefined> = { auto_proxy: PAC }
    const read = environmentReader(env)
    env['auto_proxy'] = ''
    expect(await read()).toEqual({ kind: 'script', url: PAC })
  })
})
