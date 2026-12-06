import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { servedOrigin } from '../served-origin.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'

// A protocol address is served while the packages' claims are in the address table.
beforeEach(() => { routeDomains('eth'); claimIpfsAndSwarm() })
afterEach(() => { routeNothing(); releaseSchemes(); BUILTIN_ADDRESSES.learnSchemes(() => undefined) })

describe('the address Orivon serves itself', () => {
  it('reads a protocol address as a person typed it', () => {
    expect(servedOrigin('ipfs://bafyexample/page?x=1')).toBe('ipfs://bafyexample')
    expect(servedOrigin('IPFS://bafyexample')).toBe('ipfs://bafyexample')
    expect(servedOrigin('ipns://some-name.example/a')).toBe('ipns://some-name.example')
    expect(servedOrigin('bzz://vitalik.eth/')).toBe('vitalik.eth')
  })

  it('knows the url it is served at and a name under a top-level domain a protocol serves', () => {
    expect(servedOrigin('https://ipfs.orivon/bafyexample/page')).toBe('ipfs://bafyexample')
    expect(servedOrigin('https://vitalik.eth/')).toBe('vitalik.eth')
    expect(servedOrigin('http://vitalik.eth/')).toBe('http://vitalik.eth')
  })

  it('reads a name by the scheme its page was served under, its plain URL when the source named none, and bare while nothing is known', () => {
    BUILTIN_ADDRESSES.learnSchemes((name) => ({ 'a.eth': 'web3', 'b.eth': 'https', 'c.eth': 'ipfs' })[name])
    expect(servedOrigin('https://a.eth/x')).toBe('web3://a.eth')
    expect(servedOrigin('https://b.eth/x')).toBe('https://b.eth')
    expect(servedOrigin('https://c.eth/')).toBe('ipfs://c.eth')
    expect(servedOrigin('https://d.eth/')).toBe('d.eth')
  })

  it('is undefined for every other address', () => {
    for (const url of ['https://news.example/', 'http://127.0.0.1:8080/', 'about:blank', 'data:text/html,hi', 'javascript:1', 'orivon://settings/', 'mailto:a@b.example', 'not a url', '', 'file:///etc/hosts', 'blob:https://routed.example/1']) {
      expect(servedOrigin(url), url).toBeUndefined()
    }
  })
})

describe('the address Orivon serves itself, read from the table when it is asked', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('is a name of a top-level domain a resolver put on the integration path, and undefined once the engine takes it', () => {
    expect(servedOrigin('https://shop.ox/')).toBeUndefined()
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(servedOrigin('https://shop.ox/a')).toBe('shop.ox')
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'engine', id: 'engine', state: 'on' }] }])
    expect(servedOrigin('https://shop.ox/')).toBeUndefined()
  })
})
