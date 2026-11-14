// The manual proxy a composed script carries, tested against what Chromium 152 answered for the same strings
// (`chromium-measured.test-helpers.ts`). The cases of `net/proxy_resolution/proxy_bypass_rules_unittest.cc` this follows by name:
// ParseAndMatchBasicHost, ParseAndMatchBasicDomain, ParseAndMatchBasicIP, ParseAndMatchIPBlock (including the IPv6 blocks),
// BypassLocal, WildcardAtStart, WildcardAtEnd and MultipleRules. Its expectations were not copied: that file runs against Chromium's
// C++ and its own host canonicalizer, so every expectation here was measured on a session of this build instead.

import { describe, expect, it } from 'vitest'
import { parseBypassRules } from '../bypass-rules.js'
import { proxyAnswers } from '../proxy-rules.js'
import { BYPASS_EXTRAS, BYPASS_FORMS, BYPASS_HOSTS, BYPASS_MEASURED, IMPLICIT_BYPASS, MEASURED_SCHEMES, PROXY_RULES_MEASURED } from './chromium-measured.test-helpers.js'
import { DIRECT_BASE, manual, normalised, pacHost, routing, runComposed } from './name-script.test-helpers.js'

/** Strings Chromium reads and this refuses, because the copy would have to guess: a port of 0, a host with a space or outside ASCII. */
const REFUSED_THOUGH_READ = new Set(['foo:0', 'Bücher.example', 'foo bar:80', 'PROXY foo:80'])
/** Lists Chromium reads and this refuses: `<-loopback>` (a script is never asked about those hosts), an address in a spelling it turns into another, a character class it takes literally. */
const BYPASS_REFUSED = new Set([
  '<-loopback>', 'socks5://foo.com', 'http://<local>', 'http://192.168.0.0/16', '<local>:8080', 'foo.com bar.com',
  'foo.com,<-loopback>', '<-loopback>,foo.com', 'localhost,<-loopback>', '<local>,<-loopback>', '<-loopback>,127.0.0.1', '0x7f.1', '127.1',
  'a\\*', '[abc]oo.com', 'foo.com\\', 'fo[o].com', '{a,b}.com', '01.2.3.4;001.002.003.004;1.2.3.04'
])
/** A script's answer as the table writes it: D for direct, P for any proxy. */
const SCRIPT_ANSWER = (answer: unknown): string => (answer === 'DIRECT' ? 'D' : 'P')

describe('the proxy rules a composed script carries', () => {
  describe.each(PROXY_RULES_MEASURED)('%s', (rules, measured) => {
    const unreadable = measured[0] === ''
    if (unreadable || REFUSED_THOUGH_READ.has(rules)) {
      it('is refused: the copy would not read it as Chromium does', () => {
        expect(proxyAnswers(rules)).toBeUndefined()
      })
      return
    }
    it.each(MEASURED_SCHEMES.map((scheme, at) => [scheme, measured[at] as string] as const))('answers a %s URL as Chromium does', (scheme, expected) => {
      const { answer } = runComposed(manual(rules))
      expect(normalised(answer(`${scheme}://example.com/`, 'example.com'))).toBe(expected)
    })
  })

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'])('refuses a scheme named after a property every object has: %s', (name) => {
    expect(proxyAnswers(`${name}://h:1`)).toBeUndefined()
    expect(proxyAnswers(`http=${name}://h:1`)).toBeUndefined()
    expect(proxyAnswers(`socks=${name}://h`)).toBeUndefined()
  })

  it('refuses a rule set it does not read, whole, so that the session keeps the system answer', () => {
    expect(proxyAnswers('foo:80;http=')).toBeDefined()
    expect(proxyAnswers('http=a:80;https=quic://q:1')).toBeUndefined()
    expect(proxyAnswers('http=a:80,b:c')).toBeUndefined()
  })
})

describe('the bypass rules a composed script carries', () => {
  const FIXED = 'foo:80'
  const rows = BYPASS_MEASURED.filter(([rule]) => !BYPASS_REFUSED.has(rule))

  it.each([...BYPASS_REFUSED])('refuses %j', (rule) => {
    expect(parseBypassRules([rule])).toBeUndefined()
  })

  it('refuses only the lists it names, and nothing Chromium measured is left unexplained', () => {
    const refused = [...BYPASS_MEASURED, ...BYPASS_EXTRAS.map(([rule]) => [rule] as const)].filter(([rule]) => parseBypassRules([rule]) === undefined).map(([rule]) => rule)
    expect(new Set(refused)).toEqual(BYPASS_REFUSED)
  })

  describe.each(rows)('%j', (rule, measured) => {
    const expected = measured.replace(/ /g, '')
    it('sends the hosts Chromium sends direct, and only those, whatever the form of the URL', () => {
      const { answer } = runComposed(manual(FIXED, [rule]), routing({ integration: [], launchHeld: [] }))
      const got: string[] = []
      const wanted: string[] = []
      BYPASS_HOSTS.forEach((host, at) => {
        if (IMPLICIT_BYPASS.includes(host)) return
        BYPASS_FORMS.forEach((form, index) => {
          const url = form.replace('H', host)
          got.push(`${url} ${SCRIPT_ANSWER(answer(url, pacHost(url)))}`)
          wanted.push(`${url} ${expected[at * 6 + index] as string}`)
        })
      })
      expect(got).toEqual(wanted)
    })
  })

  it.each(BYPASS_EXTRAS.filter(([rule]) => !BYPASS_REFUSED.has(rule)))('%j on its own URLs', (rule, urls, measured) => {
    const { answer } = runComposed(manual(FIXED, [rule]), routing({ integration: [], launchHeld: [] }))
    expect(urls.map((url) => SCRIPT_ANSWER(answer(url, pacHost(url)))).join('')).toBe(measured)
  })

  it('reads several entries, cut at a comma or a semicolon, and a rule with a scheme only for that scheme', () => {
    const { answer } = runComposed(manual(FIXED, ['bar.com', 'http://*.foo.com,10.0.0.0/8']), routing({ integration: [], launchHeld: [] }))
    expect(answer('http://bar.com/')).toBe('DIRECT')
    expect(answer('https://x.foo.com/')).toBe('PROXY foo:80')
    expect(answer('http://x.foo.com/')).toBe('DIRECT')
    expect(answer('https://10.2.3.4/')).toBe('DIRECT')
    expect(answer('https://11.2.3.4/')).toBe('PROXY foo:80')
  })

  it('sends every host direct when the computer names no proxy', () => {
    const { answer } = runComposed(DIRECT_BASE)
    expect(answer('https://anything.test/')).toBe('DIRECT')
  })
})
