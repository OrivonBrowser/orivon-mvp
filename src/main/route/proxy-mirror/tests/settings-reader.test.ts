// Which settings the mirror reads: the start's proxy where the start names one, whatever the computer's setting is, and the computer's otherwise.

import { describe, expect, it } from 'vitest'
import { settingsReader } from '../settings-reader.js'

describe('the settings the mirror reads', () => {
  it('are the start\'s proxy where the start names one, on every platform and whatever the environment says', async () => {
    for (const platform of ['linux', 'win32', 'darwin']) {
      const reader = settingsReader(platform, { http_proxy: 'http://elsewhere.test:1', XDG_CURRENT_DESKTOP: 'GNOME' }, { mode: 'fixed_servers', proxyRules: '127.0.0.1:8080' })
      expect(reader.source).toBe('start')
      expect(await reader.read()).toEqual({ kind: 'manual', proxyRules: '127.0.0.1:8080', exceptions: [] })
    }
  })

  it('are no proxy for a start with no proxy server, though the environment names one', async () => {
    const reader = settingsReader('linux', { http_proxy: 'http://elsewhere.test:1' }, { mode: 'direct' })
    expect(await reader.read()).toEqual({ kind: 'none' })
  })

  it('are the computer\'s, from where Chromium looks for them, where the start names none', async () => {
    expect(settingsReader('win32', {}, undefined).source).toBe('windows')
    expect(settingsReader('darwin', {}, undefined).source).toBe('macos')
    expect(settingsReader('linux', { XDG_CURRENT_DESKTOP: 'GNOME' }, undefined).source).toBe('gnome')
    const environment = settingsReader('linux', { XDG_CURRENT_DESKTOP: 'XFCE', auto_proxy: 'http://wpad.test/proxy.pac' }, undefined)
    expect(environment.source).toBe('environment')
    expect(await environment.read()).toEqual({ kind: 'script', url: 'http://wpad.test/proxy.pac' })
  })

  it('come with the places a search for a proxy script looks, of the computer the mirror runs on, from the start or not', () => {
    for (const platform of ['linux', 'win32', 'darwin']) {
      expect(typeof settingsReader(platform, {}, undefined).discover).toBe('function')
      expect(typeof settingsReader(platform, {}, { mode: 'auto_detect' }).discover).toBe('function')
    }
  })
})
