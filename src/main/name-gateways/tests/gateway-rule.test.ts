import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { provideVerifierAccess } from '../../verifier/verifier-access.js'
import { gatewayEntries, gatewayRedirectFor } from '../gateway-rule.js'
import { GATEWAY_TABLE } from '../gateway-table.js'
import { LINK_GATEWAY_TABLE } from '../link-gateway-table.js'

beforeEach(() => {
  routeDomains('eth', 'test')
  GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'names.example', namespace: '.test' }])
})
afterEach(() => {
  provideVerifierAccess({ start: () => {}, ready: async () => {} })
  GATEWAY_TABLE.set([])
  LINK_GATEWAY_TABLE.set([])
  routeNothing()
})

describe('gatewayRedirectFor', () => {
  const on = { get: () => true }
  const off = { get: () => false }
  const serves = (): boolean => true

  it('gives the name\'s address when the setting is on, the address is a gateway one and the name loads', () => {
    expect(gatewayRedirectFor(on, 'https://vitalik.eth.limo/a?b=1#c', serves)).toBe('https://vitalik.eth/a?b=1#c')
    expect(gatewayRedirectFor(on, 'https://alice.names.example/a?b=1#c', serves)).toBe('https://alice.test/a?b=1#c')
  })

  it('gives nothing without settings, with the setting off, for a non-gateway address, or for a name that does not load', () => {
    expect(gatewayRedirectFor(undefined, 'https://vitalik.eth.limo/', serves)).toBeUndefined()
    expect(gatewayRedirectFor(off, 'https://vitalik.eth.limo/', serves)).toBeUndefined()
    expect(gatewayRedirectFor(on, 'https://example.com/', serves)).toBeUndefined()
    expect(gatewayRedirectFor(on, 'https://www.eth.limo/', serves)).toBeUndefined()
    expect(gatewayRedirectFor(on, 'https://vitalik.eth.limo/', () => false)).toBeUndefined()
  })

  it('gives nothing for a host whose gateway is not in force, and follows the table as it changes', () => {
    GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }])
    expect(gatewayRedirectFor(on, 'https://alice.names.example/', serves)).toBeUndefined()
    expect(gatewayRedirectFor(on, 'https://vitalik.eth.limo/', serves)).toBe('https://vitalik.eth/')
    GATEWAY_TABLE.set([])
    expect(gatewayRedirectFor(on, 'https://vitalik.eth.limo/', serves)).toBeUndefined()
  })

  it('asks the verifier by default, which holds no name before it is started', () => {
    expect(gatewayRedirectFor(on, 'https://vitalik.eth.limo/')).toBeUndefined()
  })

  it('takes the developer-mode check from its caller', () => {
    expect(gatewayRedirectFor(on, 'https://dev.eth.limo/p', serves, (name) => name === 'dev.eth')).toBe('http://dev.eth/p')
    expect(gatewayRedirectFor(on, 'https://dev.eth.limo/p', serves, () => false)).toBe('https://dev.eth/p')
  })
})

describe('gatewayEntries', () => {
  const on = { get: () => true }

  it('maps a gateway entry to its name\'s address and keeps its other fields and every other entry', () => {
    const entries = [{ url: 'https://example.com/', title: 'A' }, { url: 'https://site.eth.limo/p?q=1#f', title: 'B' }, { url: 'https://alice.names.example/', title: 'C' }]
    expect(gatewayEntries(on, entries, () => true)).toEqual([entries[0], { url: 'https://site.eth/p?q=1#f', title: 'B' }, { url: 'https://alice.test/', title: 'C' }])
  })

  it('leaves every entry as it is when the setting is off or nothing can load the name', () => {
    const entries = [{ url: 'https://site.eth.limo/', title: '' }]
    expect(gatewayEntries({ get: () => false }, entries, () => true)).toEqual(entries)
    expect(gatewayEntries(on, entries, () => false)).toEqual(entries)
    expect(gatewayEntries(undefined, entries, () => true)).toEqual(entries)
  })
})

describe('a host a protocol integration lists for its links', () => {
  const on = { get: () => true }
  const CID = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'

  it('opens as a web address, as it did before any integration listed it: only a name resolver\'s gateway opens as a name', () => {
    LINK_GATEWAY_TABLE.set([{ host: 'ipfs.dweb.link', namespace: 'ipfs:' }, { host: 'ipns.dweb.link', namespace: 'ipns:' }, { host: 'eth.limo', namespace: 'web3:' }])
    expect(gatewayRedirectFor(on, `https://${CID}.ipfs.dweb.link/`, () => true)).toBeUndefined()
    expect(gatewayRedirectFor(on, `https://${CID}.ipns.dweb.link/x`, () => true)).toBeUndefined()
    expect(gatewayEntries(on, [{ url: `https://${CID}.ipfs.dweb.link/`, title: 'A' }], () => true)).toEqual([{ url: `https://${CID}.ipfs.dweb.link/`, title: 'A' }])
  })

  it('does not move a host a resolver lists: the same host under both tables opens as the resolver\'s name', () => {
    LINK_GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: 'web3:' }])
    expect(gatewayRedirectFor(on, 'https://vitalik.eth.limo/', () => true)).toBe('https://vitalik.eth/')
  })
})
