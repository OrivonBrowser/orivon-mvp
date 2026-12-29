// The proxy the start itself names, as the config a session that follows the computer is given in its place: the switches
// Chromium reads, in the order it reads them, and nothing when the start names none.

import { afterEach, describe, expect, it } from 'vitest'
import { forgetLaunchDeadEnd, launchedDeadEnd, setLaunchDeadEnd } from '../launch-dead-end.js'
import { forgetStartProxy, rememberStartProxy, startedWithProxy, startProxyConfig, type StartSwitches } from '../start-proxy.js'

/** A command line with the given switches, as Electron's `app.commandLine` answers for them. */
function line (switches: Record<string, string>): StartSwitches {
  return {
    hasSwitch: (name) => Object.hasOwn(switches, name),
    getSwitchValue: (name) => switches[name] ?? ''
  }
}

describe('a start that names no proxy', () => {
  it('leaves the base to the computer', () => {
    expect(startProxyConfig(line({}))).toBeUndefined()
  })

  it('is not moved by a switch that names no proxy, or a bypass list with no proxy to bypass', () => {
    expect(startProxyConfig(line({ 'disable-gpu': '', 'proxy-bypass-list': '<-loopback>' }))).toBeUndefined()
  })
})

describe('a start that names a proxy server', () => {
  it('is those servers, with no bypass rules of its own', () => {
    expect(startProxyConfig(line({ 'proxy-server': '127.0.0.1:8080' }))).toEqual({ mode: 'fixed_servers', proxyRules: '127.0.0.1:8080' })
  })

  it('keeps the rules as written, a scheme or a per-scheme list included', () => {
    expect(startProxyConfig(line({ 'proxy-server': 'socks5://127.0.0.1:1080' }))).toEqual({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1080' })
    expect(startProxyConfig(line({ 'proxy-server': 'http=a:80;https=b:443' }))).toEqual({ mode: 'fixed_servers', proxyRules: 'http=a:80;https=b:443' })
  })

  it('carries the bypass list that goes with it', () => {
    expect(startProxyConfig(line({ 'proxy-server': 'a:80', 'proxy-bypass-list': '*.example;<local>' }))).toEqual({ mode: 'fixed_servers', proxyRules: 'a:80', proxyBypassRules: '*.example;<local>' })
  })

  it('is no proxy at all when the list of servers is empty, which Chromium reads as DIRECT', () => {
    expect(startProxyConfig(line({ 'proxy-server': '' }))).toEqual({ mode: 'direct' })
  })
})

describe('a start that names a proxy script, detection or no proxy', () => {
  it('is the script at that address', () => {
    expect(startProxyConfig(line({ 'proxy-pac-url': 'http://127.0.0.1:9/proxy.pac' }))).toEqual({ mode: 'pac_script', pacScript: 'http://127.0.0.1:9/proxy.pac' })
  })

  it('is no proxy when the script has no address, which names nothing to run', () => {
    expect(startProxyConfig(line({ 'proxy-pac-url': '' }))).toEqual({ mode: 'direct' })
  })

  it('is detection', () => {
    expect(startProxyConfig(line({ 'proxy-auto-detect': '' }))).toEqual({ mode: 'auto_detect' })
  })

  it('is direct for no proxy server', () => {
    expect(startProxyConfig(line({ 'no-proxy-server': '' }))).toEqual({ mode: 'direct' })
  })
})

describe('a start that names more than one', () => {
  it('reads them in the order Electron applies them: no proxy, a script, detection, servers', () => {
    const all = { 'no-proxy-server': '', 'proxy-pac-url': 'http://p/x.pac', 'proxy-auto-detect': '', 'proxy-server': 'a:80' }
    expect(startProxyConfig(line(all))).toEqual({ mode: 'direct' })
    const { 'no-proxy-server': _none, ...withoutNone } = all
    expect(startProxyConfig(line(withoutNone))).toEqual({ mode: 'pac_script', pacScript: 'http://p/x.pac' })
    const { 'proxy-pac-url': _script, ...withoutScript } = withoutNone
    expect(startProxyConfig(line(withoutScript))).toEqual({ mode: 'auto_detect' })
  })
})

describe('whatever the start names', () => {
  it('is never the computer\'s own setting', () => {
    const starts = [{ 'proxy-server': 'a:80' }, { 'proxy-server': '' }, { 'proxy-pac-url': 'http://p/x.pac' }, { 'proxy-pac-url': '' }, { 'proxy-auto-detect': '' }, { 'no-proxy-server': '' }]
    for (const start of starts) expect(startProxyConfig(line(start))?.mode).not.toBe('system')
  })

  it('answers the same each time it is asked, the command line unchanged', () => {
    const commandLine = line({ 'proxy-server': 'a:80', 'proxy-bypass-list': '<local>' })
    expect(startProxyConfig(commandLine)).toEqual(startProxyConfig(commandLine))
  })
})

describe('the proxy the start named, remembered before the launch adds a switch of its own', () => {
  afterEach(async () => {
    const launched = launchedDeadEnd()
    forgetLaunchDeadEnd()
    forgetStartProxy()
    await (await launched?.catch(() => undefined))?.close()
  })

  /** A command line that records what the launch appends, as Electron's does. */
  function appending (switches: Record<string, string>): StartSwitches & { appendSwitch: (name: string, value?: string) => void } {
    const all = { ...switches }
    return {
      hasSwitch: (name) => Object.hasOwn(all, name),
      getSwitchValue: (name) => all[name] ?? '',
      appendSwitch: (name, value) => { all[name] = value ?? '' }
    }
  }

  it('is none when the start named none, though the launch then names its dead end as the proxy, which is not the start\'s', () => {
    const commandLine = appending({})
    rememberStartProxy(commandLine)
    expect(setLaunchDeadEnd(commandLine, 'linux')).toBe(true)
    expect(startProxyConfig(commandLine), 'read after the launch, the dead end would read as the start\'s proxy').toMatchObject({ mode: 'fixed_servers' })
    expect(startedWithProxy()).toBeUndefined()
  })

  it('is what the start named, which the launch leaves alone', () => {
    const commandLine = appending({ 'proxy-server': '127.0.0.1:8080' })
    rememberStartProxy(commandLine)
    expect(setLaunchDeadEnd(commandLine, 'linux')).toBe(false)
    expect(startedWithProxy()).toEqual({ mode: 'fixed_servers', proxyRules: '127.0.0.1:8080' })
  })
})
