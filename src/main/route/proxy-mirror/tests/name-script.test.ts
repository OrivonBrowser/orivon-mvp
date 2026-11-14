import { describe, expect, it } from 'vitest'
import { pathInSets } from '../../../../protocols/name-router.js'
import type { SystemProxyConfig } from '../../system-follow.js'
import { createNameComposer, nameScriptSource } from '../name-script.js'
import type { ScriptBase } from '../name-script.js'
import { DIRECT_BASE, FRONT, FRONT_PORT, THROWING_HELPERS, composedSource, manual, routing, runComposed, script } from './name-script.test-helpers.js'
import { runPac } from './pac-vm.test-helpers.js'

const COMPUTER = 'PROXY computer.test:3128'
/** A computer's own script that sends every host, the ones Orivon routes included, to its proxy. */
const SENDS_ALL = `function FindProxyForURL(url, host) { return "${COMPUTER}" }`
const BASES: ReadonlyArray<readonly [string, ScriptBase]> = [
  ['no proxy', DIRECT_BASE],
  ['a manual proxy', manual('computer.test:3128')],
  ['the computer\'s script', script(SENDS_ALL)]
]
/** What may follow a domain: the root dot, an empty label and more labels. Those after `.x` make `x` the last label, which is no integration domain. */
const TAILS = ['', '.', '..', '...', '..x', '..x.', '...x', '.x', '.x.']
const HIDING_TAILS = TAILS.filter((tail) => !tail.startsWith('.x'))
const NAMES = ['a', 'a.b', 'x-y.z', 'eth.a']

describe('the composed script', () => {
  describe.each(BASES)('over %s', (_, base) => {
    it.each(['vitalik.eth', 'a.b.eth', 'vitalik.eth.', 'VITALIK.ETH', 'x.orv', 'x.orivon', 'x.orivon..', 'vitalik.eth..x.', 'x..orv..y'])('answers the name front for %s, and nothing after it', (host) => {
      const { answer } = runComposed(base)
      expect(answer(`https://${host}/`, host)).toBe(FRONT)
      expect(answer(`http://${host}:8080/`, host)).toBe(FRONT)
    })

    it('never ends the front answer in DIRECT, for any spelling of an integration-path host', () => {
      const { answer } = runComposed(base)
      for (const name of NAMES) for (const domain of ['eth', 'orv', 'ETH']) for (const tail of HIDING_TAILS) {
        const host = `${name}.${domain}${tail}`
        const got = String(answer(`https://${host}/`, host))
        expect(got, host).toBe(FRONT)
        expect(got).not.toMatch(/DIRECT/)
      }
    })

    it.each(['localhost', 'intranet', 'eth', 'orv', '1.2.3.4', '10.0.0.1', '::1', '2001:db8::1', 'a.0x7f', 'a.123', '[::1]'])('never sends %s, a single label or an address, to the front', (host) => {
      const { answer } = runComposed(base)
      expect(answer(`http://${host}/`, host)).not.toBe(FRONT)
    })

    it('calls no helper that looks a host up or reads this computer\'s address', () => {
      const { answer } = runComposed(base)
      for (const host of ['a.eth', 'ordinary.test', 'x.orv.', '10.1.2.3', 'localhost']) expect(() => answer(`http://${host}/`, host)).not.toThrow()
    })

    it('holds none of the names of the helpers it never calls', () => {
      const source = composedSource(base, routing()) ?? ''
      const wrapped = base.kind === 'script' ? source.replace(SENDS_ALL, '') : source
      for (const name of Object.keys(THROWING_HELPERS)) expect(wrapped, name).not.toContain(name)
    })

    it('is ASCII, so that it is a data address', () => {
      expect(composedSource(base, routing())).toMatch(/^[\n\x20-\x7e]*$/)
    })
  })

  describe('for the hosts no integration answers', () => {
    it('is DIRECT with no proxy, whatever the host', () => {
      const { answer } = runComposed(DIRECT_BASE)
      for (const host of ['ordinary.test', 'x.engine', 'intranet', '10.0.0.1']) expect(answer(`https://${host}/`, host)).toBe('DIRECT')
    })

    it('is the proxy of a manual setting, and DIRECT where its exceptions say', () => {
      const { answer } = runComposed(manual('http=a.test:80;https=b.test:81', ['*.corp.test', '<local>']))
      expect(answer('http://ordinary.test/')).toBe('PROXY a.test:80')
      expect(answer('https://ordinary.test/')).toBe('PROXY b.test:81')
      expect(answer('https://x.corp.test/')).toBe('DIRECT')
      expect(answer('https://intranet/')).toBe('DIRECT')
    })

    it('is the computer\'s own answer for a script, and DIRECT when that script fails', () => {
      expect(runComposed(script(SENDS_ALL)).answer('https://ordinary.test/')).toBe(COMPUTER)
      expect(runComposed(script('throw new Error("broken")')).answer('https://ordinary.test/')).toBe('DIRECT')
      expect(runComposed(script('function FindProxyForURL() { throw new Error("late") }')).answer('https://ordinary.test/')).toBe('DIRECT')
    })

    it('lets the computer\'s script call the helpers it is given, which Orivon never does', () => {
      const { answer } = runComposed(script('function FindProxyForURL(url, host) { return dnsResolve(host) ? "A" : "B" }'), routing(), { dnsResolve: () => '1.2.3.4' })
      expect(answer('https://ordinary.test/')).toBe('A')
      expect(answer('https://x.eth/')).toBe(FRONT)
    })
  })

  describe('the names the launch map holds', () => {
    const CARRIED = routing({ integration: ['orv'] })

    it.each(BASES)('go to the front like every integration-path name, whatever the computer\'s setting (%s)', (_, base) => {
      const { answer } = runComposed(base, routing())
      for (const host of ['x.eth', 'x.eth.', 'X.ETH', 'x.orivon', 'x.eth..y', 'x.orv']) expect(answer(`https://${host}/`, host)).toBe(FRONT)
    })

    it.each(BASES)('stay DIRECT for the resolver rules to carry when the table does not put them on the integration path (%s)', (_, base) => {
      const { answer } = runComposed(base, CARRIED)
      for (const host of ['x.eth', 'x.eth.', 'X.ETH', 'x.orivon', 'x.eth..y']) expect(answer(`https://${host}/`, host)).toBe('DIRECT')
      expect(answer('https://x.orv/', 'x.orv')).toBe(FRONT)
    })

    it('answer DIRECT even on the engine path, as the resolver rules would carry them', () => {
      const { answer } = runComposed(DIRECT_BASE, routing({ integration: ['orv'], launchHeld: ['eth'] }))
      expect(answer('https://x.eth/', 'x.eth')).toBe('DIRECT')
      expect(answer('https://x.orv/', 'x.orv')).toBe(FRONT)
    })

    it('differ only in those names', () => {
      for (const [, base] of BASES) {
        const named = runComposed(base, routing())
        const carried = runComposed(base, CARRIED)
        for (const host of ['ordinary.test', 'x.orv', 'x.engine', 'localhost', '1.2.3.4']) expect(carried.answer(`https://${host}/`, host), host).toBe(named.answer(`https://${host}/`, host))
      }
    })
  })

  describe('the engine path and the names no group names', () => {
    it('sends an engine-path domain to the computer\'s answer, though it is not on the front', () => {
      const { answer } = runComposed(script(SENDS_ALL), routing({ engine: ['sol'] }))
      expect(answer('https://x.sol/', 'x.sol')).toBe(COMPUTER)
    })

    it('sends every other name to the front when `*` is above the engine, except an engine-path domain, a single label and an address', () => {
      const { answer } = runComposed(script(SENDS_ALL), routing({ other: 'integration', engine: ['sol'] }))
      expect(answer('https://x.anything/', 'x.anything')).toBe(FRONT)
      expect(answer('https://x.sol/', 'x.sol')).toBe(COMPUTER)
      expect(answer('https://intranet/', 'intranet')).toBe(COMPUTER)
      expect(answer('https://1.2.3.4/', '1.2.3.4')).toBe(COMPUTER)
      expect(answer('https://x.eth/', 'x.eth')).toBe(FRONT)
    })

    it('keeps `*` below the engine as the computer\'s answer', () => {
      const { answer } = runComposed(script(SENDS_ALL), routing({ other: 'engine' }))
      expect(answer('https://x.anything/', 'x.anything')).toBe(COMPUTER)
    })

    it('answers a host that is not a string with the front, which refuses it, and never with the computer\'s answer', () => {
      const { answer } = runComposed(script(SENDS_ALL))
      expect(answer('https://x.eth/', undefined as unknown as string)).toBe(FRONT)
    })
  })

  describe('reads a host as the name router does', () => {
    const PATHS = { integration: ['eth', 'orv', 'orivon'], engine: ['sol', 'test'], other: 'integration' } as const
    const hosts: string[] = []
    for (const name of NAMES) for (const domain of ['eth', 'ETH', 'orv', 'orivon', 'sol', 'test', 'com', 'Com']) for (const tail of TAILS) hosts.push(`${name}.${domain}${tail}`)
    hosts.push('eth', 'ETH', '.eth', '..eth', 'a', 'x.1', 'x.0x1f', 'x.0X1F', '1.2.3.4', 'a.1.2.3.4', 'a..', '.', '..', 'a.b.c.d.e', 'a..b.eth', 'eth..a', 'eth.a..b', 'xeth', 'x.ethx')

    it.each([true, false])('for every spelling of a name, with `*` above the engine: %s', (other) => {
      const paths = { ...PATHS, other: other ? 'integration' : 'engine' } as const
      const { answer } = runComposed(script(SENDS_ALL), routing({ port: FRONT_PORT, integration: paths.integration as unknown as string[], engine: paths.engine as unknown as string[], other: paths.other, launchHeld: [] }))
      for (const host of hosts) expect(answer(`https://${host}/`, host) === FRONT, host).toBe(pathInSets(paths, host) === 'integration')
    })
  })

  describe('composed from a script that replaces a built-in', () => {
    it('answers the same for a name, whatever the script does to the array and string methods it is run beside', () => {
      const hostile = `Array.prototype.indexOf = function () { return 0 }; String.prototype.indexOf = function () { return 0 }; Array.prototype.push = function () { throw new Error('push') }; ${SENDS_ALL}`
      const { answer } = runComposed(script(hostile))
      expect(answer('https://x.eth/', 'x.eth')).toBe(FRONT)
      expect(answer('https://x.eth..y/', 'x.eth..y')).toBe(FRONT)
    })
  })

  describe('the hosts a developer run maps to loopback', () => {
    const DEVELOPER = ['clipboardprobe.eth', 'thelounge.orivonstack.eth']
    const MAPPED_HERE = routing({ developerHosts: DEVELOPER })

    it.each(BASES)('are answered DIRECT, ahead of the front and of the computer\'s own answer (%s)', (_, base) => {
      const { answer } = runComposed(base, MAPPED_HERE)
      for (const host of [...DEVELOPER, 'CLIPBOARDPROBE.ETH', 'TheLounge.OrivonStack.eth']) expect(answer(`http://${host}/`, host), host).toBe('DIRECT')
    })

    it.each(BASES)('are exact: a name under one, a parent, a root-dot spelling and any other .eth name still go to the front (%s)', (_, base) => {
      const { answer } = runComposed(base, MAPPED_HERE)
      for (const host of ['clipboardprobe.eth.', 'clipboardprobe.eth..', 'x.clipboardprobe.eth', 'orivonstack.eth', 'x.thelounge.orivonstack.eth', 'thelounge.orivonstack.eth.', 'other.eth']) expect(answer(`https://${host}/`, host), host).toBe(FRONT)
    })

    it('are DIRECT where nothing else maps their suffix, while the rest of it keeps the computer\'s answer', () => {
      const { answer } = runComposed(script(SENDS_ALL), routing({ integration: ['orv'], launchHeld: [], engine: ['eth'], developerHosts: DEVELOPER }))
      expect(answer('http://clipboardprobe.eth/', 'clipboardprobe.eth')).toBe('DIRECT')
      expect(answer('http://other.eth/', 'other.eth')).toBe(COMPUTER)
    })

    it('add two statements to the script and change nothing else, so that a run with none composes the script it always did', () => {
      for (const [, base] of BASES) {
        const ordinary = composedSource(base, routing()) ?? ''
        const developer = composedSource(base, routing({ developerHosts: DEVELOPER })) ?? ''
        expect(ordinary).not.toContain('DEVELOPER')
        expect(developer).not.toBe(ordinary)
        expect(developer.replace(/^var DEVELOPER = .*\n/m, '').replace(/^ {2}if \(labelIn\(host, 0, host\.length, DEVELOPER\)\) return KIND_DIRECT;\n/m, '')).toBe(ordinary)
      }
    })

    it('answer every other host as a run with none does', () => {
      for (const [, base] of BASES) {
        const ordinary = runComposed(base, routing())
        const developer = runComposed(base, MAPPED_HERE)
        for (const host of ['ordinary.test', 'x.orv', 'x.orivon', 'orivonstack.eth', 'localhost', '1.2.3.4', '::1']) expect(developer.answer(`https://${host}/`, host), host).toBe(ordinary.answer(`https://${host}/`, host))
      }
    })
  })

  describe('refuses to be made', () => {
    it.each([
      ['a manual proxy with a rule Chromium reads another way', manual('quic://q:1')],
      ['a bypass list with <-loopback>', manual('a.test:80', ['<-loopback>'])],
      ['a bypass list with an IPv6 address behind a scheme', manual('a.test:80', ['http://2001:db8::1'])]
    ])('for %s', (_, base) => {
      expect(createNameComposer().compose(base, routing())).toBeUndefined()
      expect(nameScriptSource(base, routing())).toBeUndefined()
    })

    it.each([0, 65536, 1.5, -1])('for a front on the port %s', (port) => {
      expect(() => nameScriptSource(DIRECT_BASE, routing({ port }))).toThrow()
    })

    it('for a domain that is not lower-case labels', () => {
      expect(() => nameScriptSource(DIRECT_BASE, routing({ integration: ['e"th'] }))).toThrow()
      expect(() => nameScriptSource(DIRECT_BASE, routing({ integration: ['.eth'] }))).toThrow()
      expect(() => nameScriptSource(DIRECT_BASE, routing({ developerHosts: ['Probe.eth'] }))).toThrow()
      expect(() => nameScriptSource(DIRECT_BASE, routing({ developerHosts: ['probe.eth", "x'] }))).toThrow()
    })
  })

  describe('the composer', () => {
    it('hands back the same config for the same inputs, and a new one when an input changes', () => {
      const composer = createNameComposer()
      const first = composer.compose(manual('a.test:80'), routing())
      expect(composer.compose(manual('a.test:80'), routing())).toBe(first)
      expect(composer.compose(manual('b.test:80'), routing())).not.toBe(first)
      expect(composer.compose(manual('a.test:80'), routing({ port: 4322 }))).not.toBe(first)
      expect(composer.compose(manual('a.test:80'), routing({ integration: ['orv'] }))).not.toBe(first)
    })

    it('keeps the config of a script by what the script says, and a config of every kind is a data address', () => {
      const composer = createNameComposer()
      const one = composer.compose(script(SENDS_ALL), routing())
      expect(composer.compose(script(SENDS_ALL), routing())).toBe(one)
      expect(composer.compose(script(`${SENDS_ALL} `), routing())).not.toBe(one)
      expect(Object.keys(one ?? {}).sort()).toEqual(['mode', 'pacScript'])
      expect(one?.mode).toBe('pac_script')
    })

    it('holds a bounded number of configs, since a script is up to 8 MB', () => {
      const composer = createNameComposer()
      const first = composer.compose(manual('a.test:1'), routing())
      for (let port = 2; port < 6; port += 1) composer.compose(manual(`a.test:${String(port)}`), routing())
      expect(composer.compose(manual('a.test:1'), routing())).not.toBe(first)
    })

    it('records the routing each config was composed under, for the config alone, and none for a config it did not make', () => {
      const composer = createNameComposer()
      const old = routing({ integration: ['eth'] })
      const moved = routing({ integration: ['eth', 'orv'] })
      const first = composer.compose(manual('a.test:80'), old)
      const second = composer.compose(manual('a.test:80'), moved)
      expect(composer.routingOf(first as SystemProxyConfig)).toEqual(old)
      expect(composer.routingOf(second as SystemProxyConfig)).toEqual(moved)
      expect(composer.routingOf({ mode: 'system' })).toBeUndefined()
      expect(composer.routingOf({ ...(first as SystemProxyConfig) }), 'a copy of the config is not the config the session was set to').toBeUndefined()
    })

    it('keeps the routing of a config the cache has let go of while something holds the config', () => {
      const composer = createNameComposer()
      const held = composer.compose(manual('a.test:1'), routing()) as SystemProxyConfig
      for (let port = 2; port < 6; port += 1) composer.compose(manual(`a.test:${String(port)}`), routing())
      expect(composer.routingOf(held)).toEqual(routing())
    })

    it('says the size of the script, not of its data address', () => {
      const composer = createNameComposer()
      const config = composer.compose(DIRECT_BASE, routing()) as SystemProxyConfig
      expect(composer.sizeOf(config)).toBe((composedSource(DIRECT_BASE, routing()) ?? '').length)
      expect(composer.sizeOf(config)).toBeLessThan((config.pacScript ?? '').length)
      expect(composer.sizeOf({ mode: 'system' })).toBeUndefined()
    })

    it('remembers that a base could not be composed', () => {
      const composer = createNameComposer()
      expect(composer.compose(manual('quic://q:1'), routing())).toBeUndefined()
      expect(composer.compose(manual('quic://q:1'), routing())).toBeUndefined()
    })
  })

  it('runs in a context with no helper at all, for no proxy and a manual proxy', () => {
    for (const base of [DIRECT_BASE, manual('a.test:80', ['*.corp.test', '10.0.0.0/8', '<local>'])]) {
      const source = composedSource(base, routing()) ?? ''
      const { answer } = runPac(source)
      expect(answer('https://x.eth/', 'x.eth')).toBe(FRONT)
      expect(answer('https://ordinary.test/', 'ordinary.test')).toBeDefined()
    }
  })
})
