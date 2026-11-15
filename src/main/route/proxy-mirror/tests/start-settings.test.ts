// The proxy the start names, read as the settings the mirror composes over: each switch kind comes to the kind of setting a
// computer's own would, so that the composer, the check and the plain copy treat it as they treat a computer's.

import { describe, expect, it } from 'vitest'
import { settingsOfStart } from '../start-settings.js'

describe('the proxy the start names, as settings', () => {
  it('no proxy server is no proxy', () => {
    expect(settingsOfStart({ mode: 'direct' })).toEqual({ kind: 'none' })
  })

  it('servers are a manual proxy, with the exceptions of the bypass list split at the separators Chromium splits it at', () => {
    expect(settingsOfStart({ mode: 'fixed_servers', proxyRules: 'http=a:80;https=b:443', proxyBypassRules: '*.corp.test; localhost,10.0.0.0/8;;' })).toEqual({
      kind: 'manual', proxyRules: 'http=a:80;https=b:443', exceptions: ['*.corp.test', 'localhost', '10.0.0.0/8']
    })
  })

  it('servers with no bypass list have no exceptions', () => {
    expect(settingsOfStart({ mode: 'fixed_servers', proxyRules: '127.0.0.1:8080' })).toEqual({ kind: 'manual', proxyRules: '127.0.0.1:8080', exceptions: [] })
  })

  it('a script is the script at its address', () => {
    expect(settingsOfStart({ mode: 'pac_script', pacScript: 'http://127.0.0.1:9/proxy.pac' })).toEqual({ kind: 'script', url: 'http://127.0.0.1:9/proxy.pac' })
  })

  it('detection is detection', () => {
    expect(settingsOfStart({ mode: 'auto_detect' })).toEqual({ kind: 'detect' })
  })

  it('a config that names nothing to carry (the computer\'s own, or a script with no address) is not carried', () => {
    expect(settingsOfStart({ mode: 'system' })).toEqual({ kind: 'unsupported' })
    expect(settingsOfStart({ mode: 'pac_script' })).toEqual({ kind: 'unsupported' })
    expect(settingsOfStart({})).toEqual({ kind: 'unsupported' })
  })
})
