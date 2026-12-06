import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { loadTarget } from '../../browsing/load-target.js'
import { typedAddress } from '../../browsing/typed-address.js'
import { setSiteRoutes } from '../../route/site-routes.js'
import { profilePartitionFor } from '../../route/site-partition.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import { gatewayRedirectFor } from '../../name-gateways/gateway-rule.js'
import { partitionForTab } from '../../shell/tab-partition.js'
import { planFetch, planHop } from '../plan.js'
import type { PlanDeps } from '../plan.js'
import { GATEWAY_TABLE } from '../../name-gateways/gateway-table.js'
// The gateways in force for this file: the two a name resolver of `.eth` lists.
GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])

// The names the address bar reads as outside DNS or a developer's own are the browser's records; the two fakes stand where they would.
vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: (host: string) => host === 'dev.eth' }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const gatewayOn = (url: string): string | undefined => gatewayRedirectFor({ get: () => true }, url, () => true)

/** The real functions of a tab's load, for a tab with `choice`. */
function depsFor (choice?: TabTunnelChoice, gateway: PlanDeps['gateway'] = undefined): PlanDeps {
  return { typedAddress, loadTarget, partitionForTab, gateway, choice }
}

// A `.eth` name is its own origin while a name resolver of `.eth` is on the integration path, and an `ipfs://` address is a scheme the tab loads while the IPFS package's claim is in the address table.
beforeEach(() => { setSiteRoutes({ profileFor: () => undefined }); routeDomains('eth'); claimIpfsAndSwarm() })
afterEach(() => { setSiteRoutes(undefined); BUILTIN_ADDRESSES.claimSchemes([]); routeNothing() })

describe('planning a read from the text a page gave', () => {
  it.each([
    ['vitalik.eth', 'https://vitalik.eth/'],
    ['https://vitalik.eth/x?y=1', 'https://vitalik.eth/x?y=1'],
    ['example.com', 'https://example.com/'],
    ['http://example.com/a', 'http://example.com/a'],
    ['  example.com/path  ', 'https://example.com/path'],
    ['name.alt', 'http://name.alt/'],
    ['dev.eth', 'http://dev.eth/'],
    ['https://example.com/a#fragment', 'https://example.com/a'],
    [`ipfs://${CID}/a`, `https://ipfs.orivon/${CID}/a`],
    ['ipfs://vitalik.eth/', 'https://vitalik.eth/'],
    ['https://93.184.216.34/', 'https://93.184.216.34/'],
    ['https://[2606:2800:220:1:248:1893:25c8:1946]/', 'https://[2606:2800:220:1:248:1893:25c8:1946]/']
  ])('goes to %j at %j, as the address bar loads it, with no fragment', (input, url) => {
    expect(planFetch(input, depsFor())).toEqual({ kind: 'go', url, partition: undefined })
  })

  it('names the session a tab with a tunnel choice would run the address in, which is the partition a tab of that choice gets', () => {
    const nym = planFetch('example.com', depsFor('nym'))
    expect(nym).toEqual({ kind: 'go', url: 'https://example.com/', partition: profilePartitionFor('nym', 'https://example.com') })
    expect(planFetch('example.com', depsFor('direct'))).toEqual({ kind: 'go', url: 'https://example.com/', partition: profilePartitionFor('direct', 'https://example.com') })
    expect(planFetch('example.com', depsFor(undefined))).toMatchObject({ partition: undefined })
  })

  it.each([
    [''], ['   '], ['two words'], ['? example.com'], ['?'], ['search me'],
    ['javascript:alert(1)'], ['data:text/html,x'], ['file:///etc/passwd'], ['about:blank'], ['blob:https://example.com/9a'],
    ['orivon://settings'], ['orvint://GUI/x'], ['chrome://version'], ['ftp://example.com/'], ['ws://example.com/'], ['magnet:?xt=urn:btih:abc'],
    ['https://'], ['http://%'], ['ipfs://not a name'], ['ipfs://!!/'],
    [`https://example.com/${'a'.repeat(2100)}`]
  ])('is invalid for %j: not an address a read takes', (input) => {
    expect(planFetch(input, depsFor())).toEqual({ kind: 'invalid' })
  })

  it('is invalid for anything but text', () => {
    for (const input of [undefined, null, 12, {}, ['example.com'], Symbol('x')]) expect(planFetch(input, depsFor())).toEqual({ kind: 'invalid' })
  })

  it.each([
    ['https://user@example.com/'], ['https://user:secret@example.com/'], ['http://:secret@example.com/'], ['user:pw@example.com'],
    ['localhost'], ['localhost:3000'], ['http://localhost/'], ['https://app.localhost/'], ['http://LOCALHOST./'],
    ['127.0.0.1'], ['http://127.1/'], ['http://2130706433/'], ['https://10.0.0.1/'], ['https://192.168.1.1/x'], ['https://169.254.169.254/'], ['https://[::1]/'], ['https://[fe80::1]/'], ['https://100.64.0.1/']
  ])('is invalid for %j: this computer, a network behind it or credentials, as written', (input) => {
    expect(planFetch(input, depsFor())).toEqual({ kind: 'invalid' })
  })

  it('is invalid for a port other than the scheme\'s on a name the engine decides, and takes the scheme\'s own written out', () => {
    expect(planFetch('https://example.com:8443/', depsFor())).toEqual({ kind: 'invalid' })
    expect(planFetch('http://example.com:8080/', depsFor())).toEqual({ kind: 'invalid' })
    expect(planFetch('example.com:8080', depsFor())).toEqual({ kind: 'invalid' })
    expect(planFetch('https://example.com:443/a', depsFor())).toEqual({ kind: 'go', url: 'https://example.com/a', partition: undefined })
    expect(planFetch('http://example.com:80/', depsFor())).toEqual({ kind: 'go', url: 'http://example.com/', partition: undefined })
  })

  it('leaves the port of a name the integration path decides to the front and the verifier, and refuses what it must refuse of it all the same', () => {
    const onPath = vi.spyOn(BUILTIN_ADDRESSES, 'onIntegrationPath').mockImplementation((host) => host === 'vitalik.eth')
    try {
      expect(planFetch('https://vitalik.eth:8443/x', depsFor())).toEqual({ kind: 'go', url: 'https://vitalik.eth:8443/x', partition: undefined })
      expect(planFetch('https://user@vitalik.eth:8443/x', depsFor())).toEqual({ kind: 'invalid' })
      expect(planFetch('https://example.com:8443/x', depsFor())).toEqual({ kind: 'invalid' })
    } finally {
      onPath.mockRestore()
    }
  })

  it('is unavailable, not invalid, for an address on a scheme no integration serves now: installing one may make it work, and it reads where it is served once one claims it', () => {
    expect(planFetch('fixproto://hello/', depsFor())).toEqual({ kind: 'unavailable' })
    expect(planFetch('  Another1://x/y', depsFor())).toEqual({ kind: 'unavailable' })
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }])
    expect(planFetch('fixproto://hello/', depsFor())).toEqual({ kind: 'go', url: 'https://fixproto.orivon/hello/', partition: undefined })
    expect(planFetch('fixproto://not a name', depsFor())).toEqual({ kind: 'invalid' })
    expect(planFetch('fixproto://', depsFor())).toEqual({ kind: 'invalid' })
  })

  it('is invalid for a scheme the browser or the internet keeps, which no integration can ever serve', () => {
    for (const input of ['ftp://example.com/', 'chrome-extension://abc/', 'devtools://x/', 'view-source:https://example.com/', 'nostr://x/', 'mailto:me@example.com', 'orivon://x/']) {
      expect(planFetch(input, depsFor()), input).toEqual({ kind: 'invalid' })
    }
  })

  describe('with the gateway rule on', () => {
    it('reads a gateway address as the name it stands for, as the address bar does', () => {
      expect(planFetch('vitalik.eth.limo/page?q=1#f', depsFor(undefined, gatewayOn))).toEqual({ kind: 'go', url: 'https://vitalik.eth/page?q=1', partition: undefined })
      expect(planFetch('https://vitalik.eth.link/', depsFor(undefined, gatewayOn))).toEqual({ kind: 'go', url: 'https://vitalik.eth/', partition: undefined })
      expect(planFetch('vitalik.eth.limo/page', depsFor())).toEqual({ kind: 'go', url: 'https://vitalik.eth.limo/page', partition: undefined })
    })

    it('judges the address as the page wrote it, because the gateway rule drops what it cannot carry over', () => {
      expect(planFetch('https://user:pw@vitalik.eth.limo/', depsFor(undefined, gatewayOn))).toEqual({ kind: 'invalid' })
      expect(planFetch('https://vitalik.eth.limo:8443/', depsFor(undefined, gatewayOn))).toEqual({ kind: 'invalid' })
    })
  })

  it('asks the three functions of a tab\'s load and no other, and the gateway only for an address that is not served', () => {
    const typed = vi.fn(typedAddress)
    const target = vi.fn(loadTarget)
    const partition = vi.fn(partitionForTab)
    const gateway = vi.fn(gatewayOn)
    const deps: PlanDeps = { typedAddress: typed, loadTarget: target, partitionForTab: partition, gateway, choice: 'nym' }
    planFetch('example.com', deps)
    expect(typed).toHaveBeenCalledWith('example.com', undefined, gateway)
    expect(partition).toHaveBeenCalledExactlyOnceWith('https://example.com/', 'nym')
    expect(target).not.toHaveBeenCalled()
    partition.mockClear()
    planFetch('javascript:alert(1)', deps)
    expect(partition).not.toHaveBeenCalled()
  })
})

describe('planning the next hop of a read from a redirect\'s address', () => {
  const base = 'https://example.com/dir/page'

  it.each([
    ['/next', 'https://example.com/next'],
    ['next', 'https://example.com/dir/next'],
    ['//other.example/x', 'https://other.example/x'],
    ['https://other.example/x#frag', 'https://other.example/x'],
    ['http://other.example/x', 'http://other.example/x'],
    [`ipfs://${CID}/a`, `https://ipfs.orivon/${CID}/a`],
    ['ipfs://vitalik.eth/p', 'https://vitalik.eth/p'],
    ['https://vitalik.eth/', 'https://vitalik.eth/']
  ])('goes to %j at %j: a link or redirect loads as a tab loads it', (location, url) => {
    expect(planHop(location, base, depsFor())).toEqual({ kind: 'go', url, partition: undefined })
  })

  it('names the session of the address the hop moves to, which is not the session the read was in', () => {
    expect(planHop('https://other.example/', base, depsFor('nym'))).toEqual({ kind: 'go', url: 'https://other.example/', partition: profilePartitionFor('nym', 'https://other.example') })
    expect(planHop('https://other.example/', base, depsFor('direct'))).toMatchObject({ partition: profilePartitionFor('direct', 'https://other.example') })
  })

  it('serves a scheme address a redirect names, and only while an integration claims the scheme', () => {
    expect(planHop('fixproto://hello/', base, depsFor())).toEqual({ kind: 'unavailable' })
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }])
    expect(planHop('fixproto://hello/', base, depsFor())).toEqual({ kind: 'go', url: 'https://fixproto.orivon/hello/', partition: undefined })
  })

  it('applies the gateway rule to a redirect as the address bar\'s rule applies to a link', () => {
    expect(planHop('https://vitalik.eth.limo/x', base, depsFor(undefined, gatewayOn))).toEqual({ kind: 'go', url: 'https://vitalik.eth/x', partition: undefined })
    expect(planHop('https://vitalik.eth.limo/x', base, depsFor())).toEqual({ kind: 'go', url: 'https://vitalik.eth.limo/x', partition: undefined })
    expect(planHop('https://user@vitalik.eth.limo/x', base, depsFor(undefined, gatewayOn))).toEqual({ kind: 'unavailable' })
  })

  it.each([
    ['file:///etc/passwd'], ['data:text/html,x'], ['javascript:alert(1)'], ['blob:https://example.com/9a'], ['ftp://example.com/'], ['orivon://settings'], ['about:blank'],
    ['https://user:pw@example.com/'], ['http://localhost/'], ['http://127.0.0.1:8080/'], ['https://10.0.0.1/'], ['http://[::1]/'], ['https://169.254.169.254/latest'], ['https://example.com:8443/'],
    [`/${'a'.repeat(2100)}`], ['https://']
  ])('is unavailable for a redirect to %j, whatever is wrong with it, and says nothing of which', (location) => {
    expect(planHop(location, base, depsFor())).toEqual({ kind: 'unavailable' })
  })

  it('is unavailable when the base is no address', () => {
    expect(planHop('next', 'not a url', depsFor())).toEqual({ kind: 'unavailable' })
  })
})
