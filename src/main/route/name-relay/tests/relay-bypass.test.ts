// The computer's exceptions as the relay's sessions take them: an entry that could match a host on the integration path is dropped in every spelling Chromium
// matches it against, and every other entry stays, in order.

import { describe, expect, it } from 'vitest'
import { NameRouter } from '../../../../protocols/name-router.js'
import type { NameGroup } from '../../../../protocols/name-router.js'
import { withoutIntegrationNames } from '../relay-bypass.js'

const on = (key: string): NameGroup => ({ key, rows: [{ kind: 'integration', id: `resolver-${key}`, state: 'on' }] })

function routerOf (...groups: readonly NameGroup[]): NameRouter {
  const router = new NameRouter()
  router.setGroups(groups)
  return router
}

const ETH = routerOf(on('eth'), on('orv'))

describe('an exception that could match a host on the integration path', () => {
  it.each([
    ['a domain', 'eth'],
    ['a domain with its root dot', 'eth.'],
    ['a wildcard under a domain', '*.eth'],
    ['a domain written with a leading dot', '.eth'],
    ['a wildcard under a domain with its root dot', '*.eth.'],
    ['a leading dot with a root dot', '.eth.'],
    ['a wildcard around a domain', '*eth*'],
    ['a name', 'vitalik.eth'],
    ['a name with its root dot', 'vitalik.eth.'],
    ['a name with a port', 'vitalik.eth:8443'],
    ['a name with a scheme', 'https://vitalik.eth'],
    ['a name under a namespace the person added', 'shop.orv'],
    ['every name under a name', '*.vitalik.eth'],
    ['every name under a name, with its root dot', '*.vitalik.eth.'],
    ['a name of three labels', 'app.uniswap.eth'],
    ['a name of five labels', 'a.b.c.d.eth'],
    ['a name in capitals', 'VITALIK.ETH'],
    ['a wildcard under a domain in capitals', '*.ETH.'],
    ['a name a wildcard shortens', 'vital*.eth'],
    ['a wildcard that ends in the last letter of a domain', '*h.'],
    ['a wildcard that ends a domain', '*.e*h'],
    ['a name with the ideographic full stop', 'vitalik。eth'],
    ['a name with the fullwidth full stop', 'vitalik．eth'],
    ['a wildcard under a domain with the halfwidth ideographic full stop', '*｡eth'],
    ['a domain with an ideographic full stop for its root dot', '*.eth。'],
    ['a domain with only the ideographic full stop before it', '。eth'],
    ['a name with two root dots', 'vitalik.eth..'],
    ['a name with an empty label', 'vitalik..eth']
  ])('is dropped: %s (%s)', (_what, entry) => {
    expect(withoutIntegrationNames(entry, ETH), entry).toBe('')
  })

  it.each([
    ['every host', '*'],
    ['every host that ends with a root dot', '*.'],
    ['every host, twice', '**'],
    ['every host with its root dots', '*..']
  ])('is dropped, and needs no domain to say so: %s (%s)', (_what, entry) => {
    expect(withoutIntegrationNames(entry, routerOf())).toBe('')
    expect(withoutIntegrationNames(entry, ETH)).toBe('')
  })

  it('is dropped from a list, and what stays is in the order it was', () => {
    const list = 'localhost;*.eth;10.0.0.0/8;vitalik.eth.;*.example.com;<local>;*.lan.test;*.'
    expect(withoutIntegrationNames(list, ETH)).toBe('localhost;10.0.0.0/8;*.example.com;<local>;*.lan.test')
  })
})

describe('an exception that names no host of the integration path', () => {
  it.each([
    ['a host with no dot', 'localhost'],
    ['a name that is none of the integration path', 'example.com'],
    ['every name under an ordinary domain', '*.example.com'],
    ['a leading dot under an ordinary domain', '.corp.example'],
    ['an ordinary domain with its root dot', '*.example.com.'],
    ['a domain the person did not put on the path', '*.xyz'],
    ['an ordinary name that holds a domain as a label', 'eth.example.com'],
    ['an ordinary name that holds a domain as a label, under a wildcard', '*.eth.example.com'],
    ['an ordinary name that holds a domain in a label', '*.ethereum.org'],
    ['a host that has no dot, as the list writes it', '<local>'],
    ['the loopback, as the list writes it', '<-loopback>'],
    ['an IPv4 address', '127.0.0.1'],
    ['an IPv4 address with a port', '192.168.1.5:3128'],
    ['an IPv4 prefix with a wildcard', '10.*'],
    ['an IPv4 prefix with a wildcard, longer', '192.168.*'],
    ['an IPv4 block', '127.0.0.0/8'],
    ['a short IPv4 block', '169.254/16'],
    ['an IPv6 address', '::1'],
    ['an IPv6 address in brackets', '[::1]'],
    ['an IPv6 block', '2001:db8::/32'],
    ['a local name with a wildcard', '*.local'],
    ['a test host under a wildcard', '*.lan.test']
  ])('stays: %s (%s)', (_what, entry) => {
    expect(withoutIntegrationNames(entry, ETH), entry).toBe(entry)
  })

  it('stays when the list is empty or holds an empty entry', () => {
    expect(withoutIntegrationNames('', ETH)).toBe('')
    expect(withoutIntegrationNames('localhost;;<local>', ETH)).toBe('localhost;<local>')
  })
})

describe('what the router says is on the integration path', () => {
  it('drops by the table of the moment: a domain the person moved to the engine is an ordinary one', () => {
    const router = routerOf(on('eth'))
    expect(withoutIntegrationNames('*.eth.;vitalik.eth', router)).toBe('')
    router.setGroups([{ key: 'eth', rows: [{ kind: 'engine', id: 'engine', state: 'on' }, { kind: 'integration', id: 'resolver-eth', state: 'on' }] }])
    expect(withoutIntegrationNames('*.eth.;vitalik.eth', router)).toBe('*.eth.;vitalik.eth')
  })

  it('drops the domains the router always holds', () => {
    expect(withoutIntegrationNames('*.orivon.;app.orivon', routerOf())).toBe('')
  })

  it('drops every host pattern while the names no group names are on the integration path, and keeps an address block', () => {
    const router = routerOf({ key: '*', rows: [{ kind: 'integration', id: 'resolver-all', state: 'on' }] })
    expect(withoutIntegrationNames('*.example.com;localhost;10.0.0.0/8;[::1]', router)).toBe('10.0.0.0/8;[::1]')
  })
})
