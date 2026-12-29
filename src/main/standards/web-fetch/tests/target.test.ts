import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_ROUTER } from '../../../../protocols/name-router.js'
import { MAX_URL_LENGTH } from '../limits.js'
import { parseTarget } from '../target.js'
import { routeDomains, routeNothing } from '../../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

afterEach(() => { NAME_ROUTER.setGroups([]) })

const refusal = (text: unknown, base?: string): string | undefined => {
  const parsed = parseTarget(text, ['443'], base)
  return parsed.ok ? undefined : parsed.refusal
}

describe('an address as written', () => {
  it('accepts an https address and drops its fragment', () => {
    const parsed = parseTarget('https://Example.com/a/b?q=1#section')
    expect(parsed.ok && parsed.url.href).toBe('https://example.com/a/b?q=1')
  })

  it('refuses what is not an address, or is too long', () => {
    expect(refusal('')).toBe('bad-address')
    expect(refusal('not an address')).toBe('bad-address')
    expect(refusal(42)).toBe('bad-address')
    expect(refusal(`https://example.com/${'a'.repeat(MAX_URL_LENGTH)}`)).toBe('bad-address')
    expect(parseTarget(`https://example.com/${'a'.repeat(MAX_URL_LENGTH - 21)}`).ok).toBe(true)
  })

  it('refuses a scheme other than https, however it is spelled', () => {
    for (const text of ['http://example.com/', 'HTTP://example.com/', 'ftp://example.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'ws://example.com/', 'orivon://settings']) {
      expect(refusal(text), text).toBe('not-https')
    }
  })

  it('refuses a user name or a password', () => {
    expect(refusal('https://user@example.com/')).toBe('credentials')
    expect(refusal('https://user:secret@example.com/')).toBe('credentials')
    expect(refusal('https://:secret@example.com/')).toBe('credentials')
  })

  it('refuses a port other than the default', () => {
    expect(refusal('https://example.com:8443/')).toBe('port')
    expect(refusal('https://example.com:443/')).toBeUndefined()
    expect(parseTarget('https://example.com:8443/', ['443', '8443']).ok).toBe(true)
  })

  it('refuses this computer by name, in every spelling the browser would send to it', () => {
    for (const text of ['https://localhost/', 'https://LOCALHOST/', 'https://localhost./', 'https://app.localhost/', 'https://a.b.localhost:443/']) {
      expect(refusal(text), text).toBe('not-public')
    }
  })

  it('refuses a loopback, private, link-local or reserved literal in every spelling', () => {
    const literals = [
      '127.0.0.1', '127.1', '2130706433', '0x7f.0.0.1', '0177.0.0.1', '0', '0.0.0.0', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1',
      '169.254.169.254', '100.64.0.1', '224.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.1',
      '[::1]', '[::]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:10.0.0.1]', '[fe80::1]', '[fc00::1]', '[fd12:3456::1]', '[64:ff9b::7f00:1]', '[2002:7f00:1::]', '[ff02::1]'
    ]
    for (const literal of literals) expect(refusal(`https://${literal}/`), literal).toBe('not-public')
  })

  it('accepts a public literal', () => {
    expect(parseTarget('https://93.184.216.34/').ok).toBe(true)
    expect(parseTarget('https://[2606:2800:220:1:248:1893:25c8:1946]/').ok).toBe(true)
    expect(parseTarget('https://[::ffff:8.8.8.8]/').ok).toBe(true)
  })

  it('refuses the names the verifier serves from this computer, and a name under a found domain', () => {
    const found = (host: string): boolean => host.endsWith('.tunnelled')
    expect(refusal('https://vitalik.eth/')).toBe('not-public')
    expect(refusal('https://abc.ipfs.orivon/')).toBe('not-public')
    const parsed = parseTarget('https://expyuzz4wqqyqhjn.tunnelled/', ['443'], undefined, found)
    expect(parsed).toEqual({ ok: false, refusal: 'not-public' })
    expect(parseTarget('https://expyuzz4wqqyqhjn.tunnelled.example/', ['443'], undefined, found).ok).toBe(true)
  })

  it('refuses a name of a top-level domain a resolver put on the integration path while the browser runs, and takes it again on the engine path', () => {
    expect(refusal('https://shop.ox/')).toBeUndefined()
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(refusal('https://shop.ox/')).toBe('not-public')
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'engine', id: 'engine', state: 'on' }] }])
    expect(refusal('https://shop.ox/')).toBeUndefined()
  })

  it('takes an internet name a resolver above the engine decides, and refuses a name of the browser\'s own all the same', () => {
    NAME_ROUTER.setPaths({ integration: ['eth'], engine: [], other: 'integration' })
    expect(refusal('https://example.com/')).toBeUndefined()
    expect(refusal('https://vitalik.eth/')).toBe('not-public')
    expect(refusal('https://abc.ipfs.orivon/')).toBe('not-public')
  })

  it('resolves a redirect against the address it came from, and judges the result', () => {
    expect(parseTarget('/next?x=1', ['443'], 'https://example.com/a')).toMatchObject({ ok: true, url: { href: 'https://example.com/next?x=1' } })
    expect(parseTarget('//other.example/', ['443'], 'https://example.com/a')).toMatchObject({ ok: true, url: { href: 'https://other.example/' } })
    expect(refusal('http://example.com/', 'https://example.com/a')).toBe('not-https')
    expect(refusal('https://127.0.0.1/', 'https://example.com/a')).toBe('not-public')
    expect(refusal('//[::1]/', 'https://example.com/a')).toBe('not-public')
    expect(refusal('/x', 'not a base')).toBe('bad-address')
  })
})
