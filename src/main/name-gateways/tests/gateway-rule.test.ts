import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { provideVerifierAccess } from '../../verifier/verifier-access.js'
import { gatewayEntries, gatewayRedirectFor } from '../gateway-rule.js'
import { GATEWAY_TABLE } from '../gateway-table.js'

beforeEach(() => {
  NAME_ROUTER.setGroups([{ key: '.test', rows: [{ kind: 'integration', id: 'fixture', state: 'on' }] }])
  GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'names.example', namespace: '.test' }])
})
afterEach(() => {
  provideVerifierAccess({ start: () => {}, ready: async () => {} })
  GATEWAY_TABLE.set([])
  NAME_ROUTER.setGroups([])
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
