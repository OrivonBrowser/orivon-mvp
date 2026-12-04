import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { NameGateway } from '../../../contracts/index.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { gatewayTarget, isGatewayAddress } from '../gateway-address.js'

const LIMO: NameGateway = { host: 'eth.limo', namespace: '.eth' }
const LINK: NameGateway = { host: 'eth.link', namespace: '.eth' }
const FIXTURE: NameGateway = { host: 'names.example', namespace: '.test' }
const GATEWAYS = [LIMO, LINK, FIXTURE]
const never = (): boolean => false

// `.eth` is a top-level domain the build serves; `.test` is served by an integration row that is on.
beforeEach(() => { NAME_ROUTER.setGroups([{ key: '.test', rows: [{ kind: 'integration', id: 'fixture', state: 'on' }] }]) })
afterEach(() => { NAME_ROUTER.setGroups([]) })

describe('gatewayTarget', () => {
  it('maps a gateway address to the name, keeping the path, query and fragment', () => {
    expect(gatewayTarget('https://vitalik.eth.limo/a/b?x=1#h', GATEWAYS, never)).toBe('https://vitalik.eth/a/b?x=1#h')
  })

  it('maps <labels>.<host> to <labels><namespace> for any declared gateway', () => {
    expect(gatewayTarget('https://alice.names.example/p?q=1#f', GATEWAYS, never)).toBe('https://alice.test/p?q=1#f')
    expect(gatewayTarget('https://shop.alice.names.example/', GATEWAYS, never)).toBe('https://shop.alice.test/')
  })

  it('lowercases the host and upgrades http to https', () => {
    expect(gatewayTarget('http://Vitalik.ETH.limo', GATEWAYS, never)).toBe('https://vitalik.eth/')
    expect(gatewayTarget('http://Alice.Names.Example', GATEWAYS, never)).toBe('https://alice.test/')
  })

  it('keeps every label of a subdomain name', () => {
    expect(gatewayTarget('https://app.uniswap.eth.limo/', GATEWAYS, never)).toBe('https://app.uniswap.eth/')
  })

  it('treats each gateway listed for a namespace the same', () => {
    expect(gatewayTarget('https://vitalik.eth.link/x?y=2', GATEWAYS, never)).toBe('https://vitalik.eth/x?y=2')
  })

  it('keeps http for a developer-mode name', () => {
    expect(gatewayTarget('https://dev.eth.limo/p', GATEWAYS, (name) => name === 'dev.eth')).toBe('http://dev.eth/p')
  })

  it('drops userinfo', () => {
    expect(gatewayTarget('https://user:pw@vitalik.eth.limo/', GATEWAYS, never)).toBe('https://vitalik.eth/')
  })

  it('maps nothing while no gateway is in force', () => {
    expect(gatewayTarget('https://vitalik.eth.limo/', [], never)).toBeUndefined()
  })

  it('leaves every address that is not a name on a gateway alone', () => {
    const left = [
      'https://eth.limo/', 'https://www.eth.limo/', 'https://dns.eth.limo/dns-query', 'https://dns.eth.link/', 'https://www.names.example/', 'https://names.example/',
      'https://vitalik.eth.limo:8443/', 'https://xn--n3h.eth.limo/', 'https://xn--n3h.names.example/', 'https://vitalik.limo/',
      'https://vitalik.eth.limo.evil.example/', 'https://evil-eth.limo/', 'https://evil-names.example/', 'https://vitalik.eth.limo./',
      'ftp://vitalik.eth.limo/', 'not a url', '', 'https://sub.xn--n3h.eth.link/'
    ]
    for (const url of left) expect(gatewayTarget(url, GATEWAYS, never), url).toBeUndefined()
  })

  it('leaves an address alone when its name is not one the browser serves in the gateway\'s namespace', () => {
    NAME_ROUTER.setGroups([])
    expect(gatewayTarget('https://alice.names.example/', GATEWAYS, never)).toBeUndefined()
    expect(gatewayTarget('https://vitalik.eth.limo/', GATEWAYS, never)).toBe('https://vitalik.eth/')
  })

  it('never maps its own result again', () => {
    for (const url of ['https://vitalik.eth.limo/', 'https://alice.names.example/']) {
      const target = gatewayTarget(url, GATEWAYS, never)
      expect(target).toBeDefined()
      expect(gatewayTarget(target ?? '', GATEWAYS, never), url).toBeUndefined()
    }
  })

  it('never maps to a name that is itself under a gateway host, so no redirect loops', () => {
    const nested: NameGateway = { host: 'a.eth', namespace: '.eth' }
    expect(gatewayTarget('https://x.a.a.eth/', [nested], never)).toBeUndefined()
    expect(gatewayTarget('https://x.a.eth/', [nested], never)).toBe('https://x.eth/')
  })

  it('uses the gateway with the longest host when two fit', () => {
    const wide: NameGateway = { host: 'example', namespace: '.eth' }
    expect(gatewayTarget('https://alice.names.example/', [wide, FIXTURE], never)).toBe('https://alice.test/')
  })
})

describe('isGatewayAddress', () => {
  it('is true for an http or https address under a gateway host, whatever the name, service label or port', () => {
    for (const url of ['https://vitalik.eth.limo/', 'http://vitalik.eth.link/', 'https://www.eth.limo/', 'https://vitalik.eth.limo:8443/', 'https://alice.names.example/']) expect(isGatewayAddress(url, GATEWAYS), url).toBe(true)
  })

  it('is false for another scheme, a lookalike host, the bare host or an unparseable address', () => {
    for (const url of ['wss://vitalik.eth.limo/', 'https://vitalik.eth.limo.evil.example/', 'https://evil-eth.limo/', 'https://eth.limo/', 'https://names.example/', 'not a url']) expect(isGatewayAddress(url, GATEWAYS), url).toBe(false)
  })

  it('is false for every address while no gateway is in force', () => {
    expect(isGatewayAddress('https://vitalik.eth.limo/', [])).toBe(false)
  })
})
