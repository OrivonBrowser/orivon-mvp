import { describe, expect, it } from 'vitest'
import { exceptionCanaries } from '../canaries.js'
import { mirroredConfig, mirroredScriptConfig } from '../mirrored-config.js'
import { runPac } from './pac-vm.test-helpers.js'

describe('the mirrored config', () => {
  it('is the system\'s rules, then its exceptions, and no rule for a name on the integration path', () => {
    const config = mirroredConfig({ kind: 'manual', proxyRules: 'http=proxy.test:3128', exceptions: ['localhost', '*.corp.test'] })
    expect(config).toEqual({ mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128', proxyBypassRules: 'localhost;*.corp.test' })
  })

  it('has no exception of its own when the system lists none', () => {
    expect(mirroredConfig({ kind: 'manual', proxyRules: 'http=proxy.test:3128', exceptions: [] })?.proxyBypassRules).toBe('')
  })

  it.each(['none', 'detect', 'unsupported', 'unreadable'] as const)('is nothing for settings that are %s, so the sessions stay on the system\'s own', (kind) => {
    expect(mirroredConfig({ kind })).toBeUndefined()
  })

  it('is nothing for a script, whose config is made from its text once it is fetched', () => {
    expect(mirroredConfig({ kind: 'script', url: 'http://wpad.test/proxy.pac' })).toBeUndefined()
  })
})

describe('the mirrored config of a proxy script', () => {
  const SCRIPT = 'function FindProxyForURL(url, host) { return "PROXY proxy.test:3128" }'

  /** The text of the script a session is set to, from its `data:` address. */
  function sourceOf (pacScript: string | undefined): string {
    const [head, body] = (pacScript ?? '').split(',')
    expect(head).toBe('data:application/x-ns-proxy-autoconfig;base64')
    return Buffer.from(body ?? '', 'base64').toString('latin1')
  }

  it('is a script of Orivon\'s own, set by its data address and not by the address the system names', () => {
    const config = mirroredScriptConfig(SCRIPT)
    expect(config.mode).toBe('pac_script')
    expect(Object.keys(config).sort()).toEqual(['mode', 'pacScript'])
    expect(sourceOf(config.pacScript)).not.toBe(SCRIPT)
  })

  it('gives the system\'s answer for every name and answers DIRECT for none: a session set to it holds a name on the integration path before it is asked', () => {
    const { answer } = runPac(sourceOf(mirroredScriptConfig(SCRIPT).pacScript))
    expect(answer('https://ordinary.test/')).toBe('PROXY proxy.test:3128')
    for (const suffix of ['eth', 'orivon']) {
      for (const dots of ['', '.', '..']) expect(answer(`https://name.${suffix}${dots}/`)).toBe('PROXY proxy.test:3128')
    }
  })
})

describe('the addresses an exception covers', () => {
  it('are made from a suffix, a name and an address, at most three, in the list\'s order', () => {
    expect(exceptionCanaries(['*.corp.test', '.lan', 'intranet', '10.0.0.0/8', '192.168.1.5'])).toEqual(['https://probe.corp.test/', 'https://probe.lan/', 'https://intranet/'])
    expect(exceptionCanaries(['10.0.0.0/8', '192.168.1.5'])).toEqual(['https://10.0.0.0/', 'https://192.168.1.5/'])
  })

  it('leave out what a plain question shows nothing of: this machine, a port, a pattern for every host, an IPv6 range', () => {
    expect(exceptionCanaries(['localhost', '127.0.0.0/8', '[::1]', '<local>', '*', 'example.com:443', '2001:db8::/32', '169.254.0.0/16', '999.1.1.1'])).toEqual([])
  })

  it('are listed once', () => {
    expect(exceptionCanaries(['*.corp.test', '.corp.test', 'corp.test'])).toEqual(['https://probe.corp.test/', 'https://corp.test/'])
  })
})
