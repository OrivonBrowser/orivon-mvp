import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import { identity } from 'multiformats/hashes/identity'
import { sha256 } from 'multiformats/hashes/sha2'
import { RECORD_KEYS } from '../record-keys.js'
import { MAX_TEXT_RECORD_LENGTH, parseTextRecord } from '../text-records.js'
import { referenceCid } from '../../swarm/reference.js'
import { BUNDLE_HASH_PATTERN } from '../../../broker/policy/pin.js'

const DAG_PB = 0x70
const LIBP2P_KEY = 0x72
const digest = await sha256.digest(new TextEncoder().encode('site'))
const v1 = CID.createV1(DAG_PB, digest)
const v0 = CID.createV0(digest)
const ed25519 = identity.digest(new Uint8Array([0x08, 0x01, 0x12, 0x20, ...new Uint8Array(32).fill(7)]))
const key = CID.createV1(LIBP2P_KEY, ed25519)
const REFERENCE = 'ab'.repeat(32)
const ARWEAVE = 'ZnV0dXJlLW9mLXRoZS13ZWItMDEyMzQ1Njc4OWFiY2Q'
const HASH = `sha256:${'cd'.repeat(32)}`

describe('the text keys', () => {
  it('are the namespaced content.* keys, and ENSIP-5 url', () => {
    expect(RECORD_KEYS).toEqual({ ipfs: 'content.ipfs', bzz: 'content.bzz', arw: 'content.arw', magnet: 'content.magnet', ethfs: 'content.ethfs', https: 'content.https', http: 'content.http', ddoc: 'content.ddoc', web3: 'contentcontract', link: 'url' })
  })
})

describe('parseTextRecord -- content.ipfs', () => {
  const ipfs = { kind: 'ipfs', cid: v1.toString() }

  it('reads ipfs://, /ipfs/ and a bare CID, as a CIDv1', () => {
    expect(parseTextRecord('ipfs', `ipfs://${v1.toString()}`)).toEqual(ipfs)
    expect(parseTextRecord('ipfs', `/ipfs/${v1.toString()}`)).toEqual(ipfs)
    expect(parseTextRecord('ipfs', v1.toString())).toEqual(ipfs)
    expect(parseTextRecord('ipfs', v1.toString(base36))).toEqual(ipfs)
    expect(parseTextRecord('ipfs', v0.toString())).toEqual({ kind: 'ipfs', cid: v0.toV1().toString() })
  })

  it('takes a root only: a path, a query, a fragment, whitespace or nothing is no record', () => {
    for (const value of [`ipfs://${v1.toString()}/index.html`, `/ipfs/${v1.toString()}/`, `${v1.toString()}?x=1`, `${v1.toString()}#a`, ` ${v1.toString()}`, `${v1.toString()}\n`, 'ipfs://', '/ipfs/', 'ipfs://nonsense', 'https://example.com']) {
      expect(parseTextRecord('ipfs', value)).toBeUndefined()
    }
  })

  it('refuses a key where a site is named', () => {
    expect(parseTextRecord('ipfs', key.toString(base36))).toBeUndefined()
  })

  it('reads ipns:// and /ipns/ of a key in base36, base32 and base58, as the contenthash canonicalises it', () => {
    const expected = { kind: 'ipns-key', key: key.toString(base36) }
    expect(parseTextRecord('ipfs', `ipns://${key.toString(base36)}`)).toEqual(expected)
    expect(parseTextRecord('ipfs', `/ipns/${key.toString(base36)}`)).toEqual(expected)
    expect(parseTextRecord('ipfs', `ipns://${key.toString()}`)).toEqual(expected)
    const legacy = CID.createV1(LIBP2P_KEY, digest)
    expect(parseTextRecord('ipfs', `ipns://${base58btc.baseEncode(digest.bytes)}`)).toEqual({ kind: 'ipns-key', key: legacy.toString(base36) })
    expect(parseTextRecord('ipfs', `ipns://${base58btc.baseEncode(ed25519.bytes)}`)).toEqual(expected)
  })

  it('reads ipns:// of a DNS name as DNSLink, lowercased, and refuses a path or a bad name', () => {
    expect(parseTextRecord('ipfs', 'ipns://App.Example.org')).toEqual({ kind: 'dnslink', domain: 'app.example.org' })
    expect(parseTextRecord('ipfs', '/ipns/example.org')).toEqual({ kind: 'dnslink', domain: 'example.org' })
    for (const value of ['ipns://example.org/a', 'ipns://localhost', 'ipns://a..b', 'ipns://-a.com', 'ipns://', 'ipns://not a name']) {
      expect(parseTextRecord('ipfs', value)).toBeUndefined()
    }
  })

  it('refuses an ipns value that is a site CID, not a key', () => {
    expect(parseTextRecord('ipfs', `ipns://${v1.toString()}`)).toBeUndefined()
  })
})

describe('parseTextRecord -- content.bzz', () => {
  it('reads 64 hex characters, with or without bzz://, in any case', () => {
    const expected = { kind: 'swarm', cid: referenceCid(REFERENCE) }
    expect(parseTextRecord('bzz', `bzz://${REFERENCE}`)).toEqual(expected)
    expect(parseTextRecord('bzz', REFERENCE)).toEqual(expected)
    expect(parseTextRecord('bzz', REFERENCE.toUpperCase())).toEqual(expected)
  })

  it('names an encrypted reference and does not read it', () => {
    expect(parseTextRecord('bzz', `bzz://${REFERENCE}${REFERENCE}`)).toEqual({ kind: 'unsupported', protocol: 'swarm (encrypted)' })
  })

  it('refuses a wrong length, other characters and a path', () => {
    for (const value of [REFERENCE.slice(1), `${REFERENCE}0`, 'g'.repeat(64), `bzz://${REFERENCE}/index.html`, `${REFERENCE} `, 'bzz://']) {
      expect(parseTextRecord('bzz', value)).toBeUndefined()
    }
  })
})

describe('parseTextRecord -- content.arw', () => {
  it('reads ar://<id> and a bare id', () => {
    expect(parseTextRecord('arw', `ar://${ARWEAVE}`)).toEqual({ kind: 'arweave', id: ARWEAVE })
    expect(parseTextRecord('arw', ARWEAVE)).toEqual({ kind: 'arweave', id: ARWEAVE })
  })

  it('refuses a wrong length, a path and another scheme', () => {
    for (const value of [ARWEAVE.slice(1), `${ARWEAVE}a`, `ar://${ARWEAVE}/index.html`, `arweave://${ARWEAVE}`, 'ar://']) {
      expect(parseTextRecord('arw', value)).toBeUndefined()
    }
  })
})

describe('parseTextRecord -- content.magnet', () => {
  it('reads a version 1 and a version 2 magnet', () => {
    expect(parseTextRecord('magnet', `magnet:?xt=urn:btih:${'0a'.repeat(20)}&dn=x`)).toEqual({ kind: 'magnet', infohash: '0a'.repeat(20), version: 1 })
    expect(parseTextRecord('magnet', `magnet:?xt=urn:btmh:1220${'0b'.repeat(32)}`)).toEqual({ kind: 'magnet', infohash: '0b'.repeat(32), version: 2 })
  })

  it('refuses a value that is not a magnet link', () => {
    for (const value of ['0a'.repeat(20), 'magnet:?dn=x', `magnet:?xt=urn:btih:${'0a'.repeat(19)}`, 'https://example.com']) {
      expect(parseTextRecord('magnet', value)).toBeUndefined()
    }
  })
})

describe('parseTextRecord -- content.ethfs', () => {
  const POINTER = `0x${'0a'.repeat(20)}`

  it('reads an eth:// address as the File it names, in lower case', () => {
    expect(parseTextRecord('ethfs', `eth://${POINTER}`)).toEqual({ kind: 'ethfs', pointer: POINTER })
    expect(parseTextRecord('ethfs', `eth://0x${'0A'.repeat(20)}`)).toEqual({ kind: 'ethfs', pointer: POINTER })
  })

  it('refuses everything but that one form: a bare pointer, a filename, a path, a query, another scheme', () => {
    for (const value of [POINTER, 'eth://snake.svg', `eth://${POINTER}/`, `eth://${POINTER}/index.html`, `eth://${POINTER}?x=1`, `eth://${POINTER}#x`, `eth://${POINTER} `, ` eth://${POINTER}`, `ETH://${POINTER}`, `ethfs://${POINTER}`, `eth://${POINTER.slice(0, -1)}`, `eth://${POINTER}0`]) {
      expect(parseTextRecord('ethfs', value), value).toBeUndefined()
    }
  })
})

describe('parseTextRecord -- contentcontract', () => {
  const ADDRESS = `0x${'0a'.repeat(20)}`

  it('reads the contract of ERC-6821 as the site the name serves through web3://, in either spelling a record has', () => {
    expect(parseTextRecord('web3', ADDRESS)).toEqual({ kind: 'web3', address: ADDRESS, chain: 'eth' })
    expect(parseTextRecord('web3', `eth:${ADDRESS}`)).toEqual({ kind: 'web3', address: ADDRESS, chain: 'eth' })
    expect(parseTextRecord('web3', `web3://0x${'0A'.repeat(20)}`)).toEqual({ kind: 'web3', address: ADDRESS, chain: 'eth' })
    expect(parseTextRecord('web3', `es-m:${ADDRESS}`)).toEqual({ kind: 'web3', address: ADDRESS, chain: 'es-m' })
  })

  it('keeps a contract on another chain with its chain, for the words of a refusal, and refuses what is no contract', () => {
    expect(parseTextRecord('web3', `oeth:${ADDRESS}`)).toEqual({ kind: 'web3', address: ADDRESS, chain: 'oeth' })
    for (const value of ['', 'vitalik.eth', `web3://${ADDRESS}/x`, `${ADDRESS}0`, ` ${ADDRESS}`]) expect(parseTextRecord('web3', value), value).toBeUndefined()
  })
})

describe('parseTextRecord -- content.https and content.http', () => {
  it('reads an absolute URL of the key\'s own scheme', () => {
    expect(parseTextRecord('https', 'https://example.com/app/')).toEqual({ kind: 'url', scheme: 'https', url: 'https://example.com/app/' })
    expect(parseTextRecord('https', 'https://Example.com')).toEqual({ kind: 'url', scheme: 'https', url: 'https://example.com/' })
    expect(parseTextRecord('http', 'http://127.0.0.1:8080/x')).toEqual({ kind: 'url', scheme: 'http', url: 'http://127.0.0.1:8080/x' })
  })

  it('refuses the other scheme, credentials, a query, a fragment and a bare host', () => {
    for (const [type, value] of [['https', 'http://example.com'], ['http', 'https://example.com'], ['https', 'https://u:p@example.com'], ['https', 'https://example.com/?a=1'], ['https', 'https://example.com/#a'], ['https', 'example.com'], ['https', 'ipfs://x']] as const) {
      expect(parseTextRecord(type, value)).toBeUndefined()
    }
  })
})

describe('parseTextRecord -- content.ddoc', () => {
  it('reads a bundle hash', () => {
    expect(parseTextRecord('ddoc', HASH)).toEqual({ kind: 'ddoc-root', bundleHash: HASH })
  })

  it('refuses uppercase, a wrong length, no prefix and another algorithm', () => {
    for (const value of [HASH.toUpperCase(), HASH.slice(0, -1), 'cd'.repeat(32), `sha512:${'cd'.repeat(32)}`, `${HASH} `]) {
      expect(parseTextRecord('ddoc', value)).toBeUndefined()
    }
  })
})

describe('the bundle hash shape', () => {
  it('accepts what the broker pattern accepts, and refuses what it refuses', () => {
    for (const value of [HASH, HASH.toUpperCase(), HASH.slice(0, -1), `sha512:${'cd'.repeat(32)}`]) {
      expect(parseTextRecord('ddoc', value) !== undefined).toBe(BUNDLE_HASH_PATTERN.test(value))
    }
  })
})

describe('parseTextRecord -- url', () => {
  it('is a link for an https or http URL, a query and fragment included', () => {
    expect(parseTextRecord('link', 'https://example.com/about?x=1#top')).toEqual({ kind: 'link', url: 'https://example.com/about?x=1#top' })
    expect(parseTextRecord('link', 'http://example.com')).toEqual({ kind: 'link', url: 'http://example.com/' })
  })

  it('refuses every other scheme, credentials and unreadable text', () => {
    for (const value of ['javascript:alert(1)', 'data:text/html,x', 'ipfs://x', 'file:///etc/passwd', 'ftp://example.com', 'https://u:p@example.com', 'example.com', 'https://exa mple.com', 'https:\\\\example.com']) {
      expect(parseTextRecord('link', value)).toBeUndefined()
    }
  })
})

describe('parseTextRecord -- any key', () => {
  it('reads nothing from an empty value or one over the cap', () => {
    expect(parseTextRecord('ipfs', '')).toBeUndefined()
    expect(parseTextRecord('link', `https://example.com/${'a'.repeat(MAX_TEXT_RECORD_LENGTH)}`)).toBeUndefined()
    const atCap = `https://example.com/${'a'.repeat(MAX_TEXT_RECORD_LENGTH - 20)}`
    expect(atCap).toHaveLength(MAX_TEXT_RECORD_LENGTH)
    expect(parseTextRecord('link', atCap)).toBeDefined()
  })
})
