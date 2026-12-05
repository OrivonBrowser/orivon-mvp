import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { GATEWAY_TABLE } from '../../name-gateways/gateway-table.js'
import { webLinkDiffering, webLinkFor } from '../web-link.js'

const V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const V1 = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const PEER = '12D3KooWRBy97UB99e3J6hiPesre1MZeuNQvfan4gBziswrRJsNK'

// `.eth` is a name the browser serves while a name resolver of `.eth` is on the integration path. The gateways in force for these tests: two for `.eth`, the first preferred, and one for a namespace an installed resolver serves.
beforeEach(() => { routeDomains('eth'); GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }, { host: 'names.example', namespace: '.test' }]) })
afterEach(() => { GATEWAY_TABLE.set([]); routeNothing() })

describe('a name shown with no scheme', () => {
  it('opens through eth.limo when it is a .eth name, as the https address it opens does', () => {
    expect(webLinkFor('vitalik.eth')).toBe('https://vitalik.eth.limo/')
    expect(webLinkFor('vitalik.eth/blog/a?x=1#top')).toBe('https://vitalik.eth.limo/blog/a?x=1#top')
    expect(webLinkDiffering('vitalik.eth/blog')).toBe('https://vitalik.eth.limo/blog')
  })

  it('has no link for another name, a word, or a name with a port', () => {
    expect(webLinkFor('shop.fixturens/a')).toBeUndefined()
    expect(webLinkFor('example.com')).toBeUndefined()
    expect(webLinkFor('localhost')).toBeUndefined()
    expect(webLinkFor('vitalik.eth:8443/x')).toBeUndefined()
    expect(webLinkFor('some words.eth')).toBeUndefined()
  })
})

describe('a name of a namespace with a gateway in force', () => {
  it('opens through the first gateway listed for the namespace, whichever way it is shown', () => {
    expect(webLinkFor('https://alice.test/a?b=1#c')).toBe('https://alice.names.example/a?b=1#c')
    expect(webLinkFor('ipfs://shop.alice.test/x')).toBe('https://shop.alice.names.example/x')
    expect(webLinkFor('alice.test/x')).toBe('https://alice.names.example/x')
  })

  it('has no link while no gateway is in force for its namespace, and an ordinary address stays as it is', () => {
    GATEWAY_TABLE.set([{ host: 'names.example', namespace: '.test' }])
    expect(webLinkFor('https://vitalik.eth/')).toBeUndefined()
    expect(webLinkFor('ipfs://vitalik.eth/')).toBeUndefined()
    expect(webLinkFor('vitalik.eth')).toBeUndefined()
    expect(webLinkFor('https://example.com/')).toBe('https://example.com/')
    GATEWAY_TABLE.set([])
    expect(webLinkFor('https://alice.test/')).toBe('https://alice.test/')
  })

  it('writes the link with the gateways it is handed, for a caller that asks for another set', () => {
    expect(webLinkFor('https://vitalik.eth/x', (namespace) => namespace === '.eth' ? { host: 'eth.link', namespace } : undefined)).toBe('https://vitalik.eth.link/x')
  })
})

describe('a .eth name', () => {
  it('opens through eth.limo, whichever way it is shown', () => {
    expect(webLinkFor('ipfs://vitalik.eth')).toBe('https://vitalik.eth.limo/')
    expect(webLinkFor('ipns://vitalik.eth')).toBe('https://vitalik.eth.limo/')
    expect(webLinkFor('https://vitalik.eth')).toBe('https://vitalik.eth.limo/')
    expect(webLinkFor('http://vitalik.eth/')).toBe('https://vitalik.eth.limo/')
  })

  it('keeps the path, the query and the fragment, and the trailing slash or its absence', () => {
    expect(webLinkFor('ipfs://vitalik.eth/blog/2024/?a=1&b=two#top')).toBe('https://vitalik.eth.limo/blog/2024/?a=1&b=two#top')
    expect(webLinkFor('ipfs://vitalik.eth/blog')).toBe('https://vitalik.eth.limo/blog')
    expect(webLinkFor('ipfs://vitalik.eth/')).toBe('https://vitalik.eth.limo/')
    expect(webLinkFor('ipns://vitalik.eth?a=1')).toBe('https://vitalik.eth.limo/?a=1')
    expect(webLinkFor('ipfs://vitalik.eth#top')).toBe('https://vitalik.eth.limo/#top')
    expect(webLinkFor('https://vitalik.eth/x?y=1#z')).toBe('https://vitalik.eth.limo/x?y=1#z')
  })

  it('keeps percent-encoding as it is, and encodes what a browser would', () => {
    expect(webLinkFor('ipfs://vitalik.eth/a%20b/%E2%9C%93?q=%26x#f%2Fg')).toBe('https://vitalik.eth.limo/a%20b/%E2%9C%93?q=%26x#f%2Fg')
    expect(webLinkFor('ipfs://vitalik.eth/a b')).toBeUndefined()
  })

  it('handles names of several labels', () => {
    expect(webLinkFor('ipfs://app.sub.name.eth/x')).toBe('https://app.sub.name.eth.limo/x')
    expect(webLinkFor('https://app.sub.name.eth/x')).toBe('https://app.sub.name.eth.limo/x')
  })

  it('lowercases the name and the scheme, and leaves the path\'s case alone', () => {
    expect(webLinkFor('IPFS://Vitalik.ETH/Blog/Post')).toBe('https://vitalik.eth.limo/Blog/Post')
    expect(webLinkFor('HTTPS://VITALIK.ETH/Blog')).toBe('https://vitalik.eth.limo/Blog')
  })

  it('refuses what is not a name another browser could reach', () => {
    for (const bad of ['ipfs://eth', 'ipfs://.eth', 'ipfs://a..eth', 'ipfs://-a.eth', 'ipfs://vit alik.eth', 'ipfs://vitalik.eth.', 'ipfs://vitalik.eth:8080/', 'ipfs://user@vitalik.eth/', 'https://vitalik.eth:8443/', 'https://user@vitalik.eth/', 'ipfs://vétalik.eth/']) {
      expect(webLinkFor(bad), bad).toBeUndefined()
    }
  })

  it('has no link for a name under a domain a name resolver decides when no gateway serves it, whichever way it is written, and the address as it is while no row decides the domain', () => {
    const names = ['https://linagee.fixturens', 'http://linagee.fixturens/x?y=1', 'https://app.linagee.fixturens/', 'ipfs://linagee.fixturens', 'ipns://linagee.fixturens/x']
    for (const address of names.slice(0, 3)) expect(webLinkFor(address), address).toBe(address)
    routeDomains('fixturens')
    for (const address of names) {
      expect(webLinkFor(address), address).toBeUndefined()
      expect(webLinkDiffering(address), address).toBeUndefined()
    }
  })

  it('does not rewrite a name that merely ends in eth', () => {
    expect(webLinkFor('https://example.com/vitalik.eth')).toBe('https://example.com/vitalik.eth')
    expect(webLinkFor('https://beth.example/')).toBe('https://beth.example/')
  })
})

describe('an IPFS content address', () => {
  it('opens through a dweb.link subdomain, the CID as it is when it is CIDv1 base32', () => {
    expect(webLinkFor(`ipfs://${V1}/docs/a.html?x=1#y`)).toBe(`https://${V1}.ipfs.dweb.link/docs/a.html?x=1#y`)
    expect(webLinkFor(`ipfs://${V1}`)).toBe(`https://${V1}.ipfs.dweb.link/`)
  })

  it('converts a CIDv0 to CIDv1 base32, since a subdomain is lowercase', () => {
    expect(webLinkFor(`ipfs://${V0}/x`)).toBe(`https://${V1}.ipfs.dweb.link/x`)
  })

  it('accepts the uppercase spelling of a base32 CID and lowers it', () => {
    expect(webLinkFor(`ipfs://${V1.toUpperCase()}/x`)).toBe(`https://${V1}.ipfs.dweb.link/x`)
  })

  it('refuses an invalid CID, a name that is not one, and a DNSLink domain', () => {
    for (const bad of ['ipfs://Qm123', 'ipfs://bafybeie5nqv6kd3', `ipfs://${V1}x`, 'ipfs://notacid', 'ipfs://docs.ipfs.tech/', 'ipfs://', 'ipfs:///x']) {
      expect(webLinkFor(bad), bad).toBeUndefined()
    }
  })

  it('refuses a CID too long for one host label', () => {
    // A sha2-512 CIDv1 in base32 is a valid CID, 110 characters long.
    expect(canonicalCid('bafybgqd3ks3gqnwb7porhusedwpbing4mlfgo75wr5p6m2sgjovn5tn5ablw7dllllb3zsaiis35kcy4yzqdirf347h47d6avipohrrw3hrts')).toBeDefined()
    expect(webLinkFor('ipfs://bafybgqd3ks3gqnwb7porhusedwpbing4mlfgo75wr5p6m2sgjovn5tn5ablw7dllllb3zsaiis35kcy4yzqdirf347h47d6avipohrrw3hrts/x')).toBeUndefined()
  })
})

describe('an IPNS key', () => {
  it('opens through an ipns.dweb.link subdomain', () => {
    expect(webLinkFor(`ipns://${KEY}/a/b?q=1#f`)).toBe(`https://${KEY}.ipns.dweb.link/a/b?q=1#f`)
  })

  it('converts a bare peer ID to the libp2p-key CIDv1 in base36', () => {
    expect(webLinkFor(`ipns://${PEER}/`)).toBe(`https://${KEY}.ipns.dweb.link/`)
  })

  it('refuses what is not a key, and a DNSLink domain', () => {
    for (const bad of ['ipns://notakey', 'ipns://example.com/', 'ipns://k51qzi5uqu5dlvj2', 'ipns://']) {
      expect(webLinkFor(bad), bad).toBeUndefined()
    }
  })
})

describe('an ordinary web address', () => {
  it('comes back unchanged', () => {
    for (const url of ['https://example.com/', 'http://example.com/a?b=1#c', 'https://sub.example.co.uk:8443/x%20y', 'http://localhost:3000/']) {
      expect(webLinkFor(url), url).toBe(url)
    }
  })
})

describe('an address with no web link', () => {
  it('is refused: Orivon pages, files, other schemes, Orivon\'s own hosts, text that is no address', () => {
    for (const none of ['orivon://settings', 'orivon://history', 'file:///home/a/b.html', 'view-source:https://example.com/', 'javascript:alert(1)', 'data:text/html,hi', 'bzz://vitalik.eth', 'swarm://abc', 'chrome-extension://abc/page.html', 'https://abc.ipfs.orivon/x', 'https://ipfs.orivon/name', 'example.com', '', '   ', 'ftp://example.com/']) {
      expect(webLinkFor(none), none).toBeUndefined()
    }
  })

  it('is refused when the text holds a space or a control character', () => {
    expect(webLinkFor('https://example.com/a b')).toBeUndefined()
    expect(webLinkFor('ipfs://vitalik.eth/\u0000')).toBeUndefined()
    expect(webLinkFor('ipfs://vitalik.eth/a\nb')).toBeUndefined()
  })
})

describe('webLinkDiffering', () => {
  it('is the link where it says something the address does not, and nothing for a web address', () => {
    expect(webLinkDiffering('ipfs://vitalik.eth/x')).toBe('https://vitalik.eth.limo/x')
    expect(webLinkDiffering('https://example.com/')).toBeUndefined()
    expect(webLinkDiffering('https://example.com/ ')).toBeUndefined()
    expect(webLinkDiffering('orivon://settings')).toBeUndefined()
  })
})
