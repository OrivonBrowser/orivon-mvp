// What the record codec reads, record by record: every value a contenthash, a text record, a DNSLink value, a resolver's default or a typed
// address can be, with its refusals ("nothing repaired"). A pointer here is the shape the codec gives, built through the unit tests' pointer helpers.

import { describe, expect, it } from 'vitest'
import { varint } from 'multiformats'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import { identity } from 'multiformats/hashes/identity'
import { sha256 } from 'multiformats/hashes/sha2'
import * as Digest from 'multiformats/hashes/digest'
import { hexToBytes } from 'viem'
import { BUNDLE_HASH_PATTERN } from '../../broker/policy/pin.js'
import type { ContentPointer } from '../../protocols/resolution/records.js'
import { referenceCid } from '../../packages/swarm/library/reference.js'
import { SWARM_ETH } from '../../packages/swarm/library/tests/live-vectors.js'
import { MAX_TEXT_RECORD_LENGTH, contentOf, fixesContentId, namesContentByAddress, readsFromNodeOnly, contenthashCodeOf, dnslinkTypeOf, keyCodecOf, keyOf, nameOf, readContenthash, readDefault, readText, readerChecks, readsDnsNames, textKeyOf, writtenOf } from '../record-reading.js'
import type { RecordPointer } from '../record-reading.js'
import { RECORD_TYPES, UNREAD_CODE_NAMES, recordTypeDefinition } from '../record-types/index.js'
import { matchIdentifier } from '../record-type.js'
import { arweaveContent, dnslinkName, ethfsFile, ipfsContent, ipnsKey, magnetContent, swarmContent } from '../../protocols/resolution/tests/content-pointers.test-helpers.js'

const DAG_PB = 0x70
const RAW = 0x55
const LIBP2P_KEY = 0x72
const SWARM_MANIFEST = 0xfa
const KECCAK_256 = 0x1b

function contenthash (protocol: number, value: Uint8Array): Uint8Array {
  const prefix = varint.encodeTo(protocol, new Uint8Array(varint.encodingLength(protocol)))
  const out = new Uint8Array(prefix.length + value.length)
  out.set(prefix)
  out.set(value, prefix.length)
  return out
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const content = await sha256.digest(text('hello'))
const dagPb = CID.createV1(DAG_PB, content)
// An Ed25519 public key, protobuf-wrapped as libp2p does, is small enough to inline as an identity multihash.
const ed25519Key = identity.digest(new Uint8Array([0x08, 0x01, 0x12, 0x20, ...new Uint8Array(32).fill(7)]))
const keyName = CID.createV1(LIBP2P_KEY, ed25519Key).toString(base36)
const digest = await sha256.digest(text('site'))
const unsupported = (protocol: string): RecordPointer => ({ kind: 'unsupported', protocol })

describe('a contenthash', () => {
  it('reads nothing from an empty contenthash', () => {
    expect(readContenthash(new Uint8Array())).toBeUndefined()
  })

  it('decodes a content id to a CIDv1 string', () => {
    expect(readContenthash(contenthash(0xe3, dagPb.bytes))).toEqual(ipfsContent(dagPb.toString()))
    const raw = CID.createV1(RAW, content)
    expect(readContenthash(contenthash(0xe3, raw.bytes))).toEqual(ipfsContent(raw.toString()))
  })

  it('upgrades a stored CIDv0 to v1', () => {
    const v0 = CID.createV0(content)
    expect(readContenthash(contenthash(0xe3, v0.bytes))).toEqual(ipfsContent(v0.toV1().toString()))
  })

  it('decodes a key to its canonical base36 form', () => {
    expect(readContenthash(contenthash(0xe5, CID.createV1(LIBP2P_KEY, ed25519Key).bytes))).toEqual(ipnsKey(keyName))
  })

  it('canonicalises a key stored under another codec, as older records do', () => {
    const peerId = CID.createV1(DAG_PB, content)
    expect(readContenthash(contenthash(0xe5, peerId.bytes))).toEqual(ipnsKey(CID.createV1(LIBP2P_KEY, content).toString(base36)))
  })

  it('decodes a DNS name in identity-hash form as DNSLink, lowercased', () => {
    const domain = CID.createV1(DAG_PB, identity.digest(text('App.Uniswap.org')))
    expect(readContenthash(contenthash(0xe5, domain.bytes))).toEqual(dnslinkName('app.uniswap.org'))
  })

  it('refuses an identity-hash value that is not a DNS name', () => {
    for (const name of ['localhost', 'a..b', '-a.com', 'a b.com', 'x'.repeat(64) + '.com']) {
      const cid = CID.createV1(DAG_PB, identity.digest(text(name)))
      expect(readContenthash(contenthash(0xe5, cid.bytes))).toEqual(unsupported('ipns (malformed)'))
    }
    const notUtf8 = CID.createV1(DAG_PB, identity.digest(new Uint8Array([0xff, 0x2e, 0x63])))
    expect(readContenthash(contenthash(0xe5, notUtf8.bytes))).toEqual(unsupported('ipns (malformed)'))
  })

  it('names a code no type reads as unsupported, and the codes it knows a name of by that name', () => {
    expect(readContenthash(contenthash(0x1234, new Uint8Array([1])))).toEqual(unsupported('0x1234'))
    // Which names the three codes have is the file's; that they are the words the reader before the data gave is the parity test's.
    expect([...UNREAD_CODE_NAMES.keys()]).toEqual([0x01bc, 0x01bd, 0xb19910])
    for (const [code, name] of UNREAD_CODE_NAMES) expect(readContenthash(contenthash(code, new Uint8Array([1])))).toEqual(unsupported(name))
  })

  describe('a transaction id', () => {
    it('decodes the 32 bytes of a transaction id to its 43-character base64url form', () => {
      const bytes = Uint8Array.from({ length: 32 }, (_, i) => i * 8 + 1)
      const expected = Buffer.from(bytes).toString('base64url')
      expect(expected).toHaveLength(43)
      expect(readContenthash(contenthash(0xb29910, bytes))).toEqual(arweaveContent(expected))
    })

    it('refuses a value that is not 32 bytes', () => {
      expect(readContenthash(contenthash(0xb29910, new Uint8Array([1, 2])))).toEqual(unsupported('arweave (malformed)'))
      expect(readContenthash(contenthash(0xb29910, new Uint8Array(33)))).toEqual(unsupported('arweave (malformed)'))
    })
  })

  describe('a keccak-256 reference', () => {
    const reference = new Uint8Array(32).fill(7)
    const cidWith = (codec: number, hashCode = KECCAK_256): CID => CID.createV1(codec, Digest.create(hashCode, reference))

    it('reads the live value of a name that holds one as the CID of that reference', () => {
      expect(readContenthash(hexToBytes(SWARM_ETH.contenthash as `0x${string}`))).toEqual(swarmContent(referenceCid(SWARM_ETH.feedManifestRoot)))
    })

    it('canonicalises whatever codec a value carries, since the content is verified by its hash alone', () => {
      const expected = swarmContent(cidWith(SWARM_MANIFEST).toString())
      expect(readContenthash(contenthash(0xe4, cidWith(0x03fa).bytes))).toEqual(expected)
      expect(readContenthash(contenthash(0xe4, cidWith(RAW).bytes))).toEqual(expected)
    })

    it('refuses a value that is not a keccak-256 CID of 32 bytes', () => {
      expect(readContenthash(contenthash(0xe4, new Uint8Array([1, 2])))).toEqual(unsupported('swarm (malformed)'))
      expect(readContenthash(contenthash(0xe4, cidWith(SWARM_MANIFEST, 0x12).bytes))).toEqual(unsupported('swarm (malformed)'))
      expect(readContenthash(contenthash(0xe4, new Uint8Array([...cidWith(SWARM_MANIFEST).bytes, 0])))).toEqual(unsupported('swarm (malformed)'))
    })
  })

  it('refuses a malformed CID or trailing bytes, never guessing', () => {
    expect(readContenthash(contenthash(0xe3, new Uint8Array([1, 2, 3])))).toEqual(unsupported('ipfs (malformed)'))
    expect(readContenthash(contenthash(0xe3, new Uint8Array([...dagPb.bytes, 0])))).toEqual(unsupported('ipfs (malformed)'))
    expect(readContenthash(contenthash(0xe5, new Uint8Array([9])))).toEqual(unsupported('ipns (malformed)'))
  })

  it('refuses a truncated varint', () => {
    expect(readContenthash(new Uint8Array([0xe3]))).toEqual(unsupported('malformed'))
  })

  describe('the text of an address', () => {
    const POINTER = `0x${'ab'.repeat(20)}`

    it('reads the UTF-8 text of an address as the File it names, in lower case', () => {
      expect(readContenthash(text(`eth://${POINTER}`))).toEqual(ethfsFile(POINTER))
      expect(readContenthash(text(`eth://0x${'AB'.repeat(20)}`))).toEqual(ethfsFile(POINTER))
    })

    it('reads nothing as another codec when the pointer is wrong: the value is unsupported', () => {
      for (const value of [`eth://${POINTER}x`, `eth://${POINTER}/`, `eth://${POINTER}\n`, `eth://${POINTER.slice(0, -2)}`, `eth://${POINTER.replace('0x', '')}`, 'eth://', 'eth://vitalik.eth', `eth://${POINTER}/index.html`]) {
        expect(readContenthash(text(value)), value).toEqual(unsupported('eth (malformed)'))
      }
      expect(readContenthash(new Uint8Array([...text(`eth://${POINTER}`), 0xff]))).toEqual(unsupported('eth (malformed)'))
    })

    it('has the exact prefix or none: a capital, a truncated prefix and another scheme fall to the codec table', () => {
      expect(readContenthash(text(`ETH://${POINTER}`))).toEqual(unsupported('0x45'))
      expect(readContenthash(text(`eth:/${POINTER}`))).toEqual(unsupported('0x65'))
      expect(readContenthash(text(`ipfs://${POINTER}`))).toEqual(unsupported('0x69'))
    })

    it('leaves a coded contenthash as it was', () => {
      expect(readContenthash(contenthash(0xe3, dagPb.bytes))).toEqual(ipfsContent(dagPb.toString()))
    })
  })
})

describe('the text keys and names the data gives', () => {
  it('are the content.* keys, the one contract key, and the names a person reads', () => {
    expect(Object.fromEntries(RECORD_TYPES.map((definition) => [definition.recordType, textKeyOf(definition.recordType)]))).toEqual({
      ipfs: 'content.ipfs', bzz: 'content.bzz', arw: 'content.arw', magnet: 'content.magnet', ethfs: 'content.ethfs', web3: 'contentcontract', https: 'content.https', http: 'content.http'
    })
    expect(Object.fromEntries(RECORD_TYPES.map((definition) => [definition.recordType, nameOf(definition.recordType)]))).toEqual({
      ipfs: 'IPFS', bzz: 'Swarm', arw: 'Arweave', magnet: 'Torrent', ethfs: 'EthFS', web3: 'Web3', https: 'HTTPS', http: 'HTTP'
    })
    expect(recordTypeDefinition('ipfs')?.key?.name).toBe('IPNS')
    expect(textKeyOf('ddoc')).toBeUndefined()
    expect(nameOf('gopher')).toBeUndefined()
  })

  it('say only the types whose content a source that hashes every block itself checks', () => {
    expect(RECORD_TYPES.filter((definition) => readerChecks(definition.recordType)).map((definition) => definition.recordType)).toEqual(['ipfs', 'bzz'])
    expect(readerChecks('gopher')).toBe(false)
  })
})

describe('the facts a record type gives the host about its content', () => {
  it('name the types a bare value can name content of, those whose content id a record fixes, and those read from a node alone', () => {
    const of = (test: (type: string) => boolean): string[] => RECORD_TYPES.map((definition) => definition.recordType).filter(test)
    expect(of(namesContentByAddress)).toEqual(['ipfs', 'bzz', 'arw', 'magnet'])
    expect(of(fixesContentId)).toEqual(['ipfs', 'bzz'])
    expect(of(readsFromNodeOnly)).toEqual(['bzz'])
    for (const type of ['gopher', 'ddoc', 'link', 'contenthash']) expect([namesContentByAddress(type), fixesContentId(type), readsFromNodeOnly(type)], type).toEqual([false, false, false])
  })
})

describe('a text record of ipfs', () => {
  const v1 = CID.createV1(DAG_PB, digest)
  const v0 = CID.createV0(digest)
  const key = CID.createV1(LIBP2P_KEY, ed25519Key)
  const ipfs = ipfsContent(v1.toString())

  it('reads ipfs://, /ipfs/ and a bare CID, as a CIDv1', () => {
    expect(readText('ipfs', `ipfs://${v1.toString()}`)).toEqual(ipfs)
    expect(readText('ipfs', `/ipfs/${v1.toString()}`)).toEqual(ipfs)
    expect(readText('ipfs', v1.toString())).toEqual(ipfs)
    expect(readText('ipfs', v1.toString(base36))).toEqual(ipfs)
    expect(readText('ipfs', v0.toString())).toEqual(ipfsContent(v0.toV1().toString()))
  })

  it('takes a root only: a path, a query, a fragment, whitespace or nothing is no record', () => {
    for (const value of [`ipfs://${v1.toString()}/index.html`, `/ipfs/${v1.toString()}/`, `${v1.toString()}?x=1`, `${v1.toString()}#a`, ` ${v1.toString()}`, `${v1.toString()}\n`, 'ipfs://', '/ipfs/', 'ipfs://nonsense', 'https://example.com']) {
      expect(readText('ipfs', value), value).toBeUndefined()
    }
  })

  it('refuses a key where a site is named', () => {
    expect(readText('ipfs', key.toString(base36))).toBeUndefined()
  })

  it('reads ipns:// and /ipns/ of a key in base36, base32 and base58, as the contenthash canonicalises it', () => {
    const expected = ipnsKey(key.toString(base36))
    expect(readText('ipfs', `ipns://${key.toString(base36)}`)).toEqual(expected)
    expect(readText('ipfs', `/ipns/${key.toString(base36)}`)).toEqual(expected)
    expect(readText('ipfs', `ipns://${key.toString()}`)).toEqual(expected)
    const legacy = CID.createV1(LIBP2P_KEY, digest)
    expect(readText('ipfs', `ipns://${base58btc.baseEncode(digest.bytes)}`)).toEqual(ipnsKey(legacy.toString(base36)))
    expect(readText('ipfs', `ipns://${base58btc.baseEncode(ed25519Key.bytes)}`)).toEqual(expected)
  })

  it('reads ipns:// of a DNS name as DNSLink, lowercased, and refuses a path or a bad name', () => {
    expect(readText('ipfs', 'ipns://App.Example.org')).toEqual(dnslinkName('app.example.org'))
    expect(readText('ipfs', '/ipns/example.org')).toEqual(dnslinkName('example.org'))
    for (const value of ['ipns://example.org/a', 'ipns://localhost', 'ipns://a..b', 'ipns://-a.com', 'ipns://', 'ipns://not a name']) {
      expect(readText('ipfs', value), value).toBeUndefined()
    }
  })

  it('refuses an ipns value that is a site CID, not a key', () => {
    expect(readText('ipfs', `ipns://${v1.toString()}`)).toBeUndefined()
  })

  it('reads an ipns:// key spelled as a CID in base58btc as the key its base36 spelling names', () => {
    const z = 'zdvgq3Z4zhVPvL6KjVtDAc6D1MJJLTahqPw3UjY8PMXMXYaTN'
    const parsed = CID.parse(z)
    expect(parsed.code).toBe(LIBP2P_KEY)
    expect(parsed.toString(base36)).toBe('k2k4r8k7jc367rab3yb0douij1tjztkdrs2fkej4ygdfw2osh4epzadx')
    expect(readText('ipfs', `ipns://${z}`)).toEqual(ipnsKey(parsed.toString(base36)))
    expect(readText('ipfs', `/ipns/${z}`)).toEqual(ipnsKey(parsed.toString(base36)))
  })

  it('refuses an ipns:// site CID spelled in base58btc, though its characters also decode as a multihash', () => {
    // Its text, read as bare base58, is a valid multihash: only the start of a peer ID (`Qm`, `1`) may take that reading.
    const z = 'zdj7WkMffisHJXJ9iuTTaSutehPfJW5tPoDd75GqMNa5HaELY'
    expect(CID.parse(z).code).toBe(DAG_PB)
    expect(() => Digest.decode(base58btc.baseDecode(z))).not.toThrow()
    expect(readText('ipfs', `ipns://${z}`)).toBeUndefined()
    expect(readText('ipfs', `/ipns/${z}`)).toBeUndefined()
    expect(readText('ipfs', `ipfs://${z}`)).toEqual(ipfsContent(CID.parse(z).toString()))
  })

  it('reads the legacy peer ID forms and the k51 key as before', () => {
    const peerId = base58btc.baseEncode(ed25519Key.bytes)
    expect(peerId.startsWith('12D3KooW')).toBe(true)
    expect(readText('ipfs', `ipns://${peerId}`)).toEqual(ipnsKey(keyName))
    const legacyName = base58btc.baseEncode(digest.bytes)
    expect(legacyName.startsWith('Qm')).toBe(true)
    expect(readText('ipfs', `ipns://${legacyName}`)).toEqual(ipnsKey(CID.createV1(LIBP2P_KEY, digest).toString(base36)))
    expect(readText('ipfs', `ipns://${keyName}`)).toEqual(ipnsKey(keyName))
    expect(readText('ipfs', `ipns://${CID.createV1(LIBP2P_KEY, ed25519Key).toString()}`)).toEqual(ipnsKey(keyName))
  })
})

describe('a text record of bzz', () => {
  const REFERENCE = 'ab'.repeat(32)

  it('reads 64 hex characters, with or without bzz://, in any case', () => {
    const expected = swarmContent(referenceCid(REFERENCE))
    expect(readText('bzz', `bzz://${REFERENCE}`)).toEqual(expected)
    expect(readText('bzz', REFERENCE)).toEqual(expected)
    expect(readText('bzz', REFERENCE.toUpperCase())).toEqual(expected)
  })

  it('names an encrypted reference and does not read it', () => {
    expect(readText('bzz', `bzz://${REFERENCE}${REFERENCE}`)).toEqual(unsupported('swarm (encrypted)'))
  })

  it('refuses a wrong length, other characters and a path', () => {
    for (const value of [REFERENCE.slice(1), `${REFERENCE}0`, 'g'.repeat(64), `bzz://${REFERENCE}/index.html`, `${REFERENCE} `, 'bzz://']) {
      expect(readText('bzz', value), value).toBeUndefined()
    }
  })
})

describe('a text record of arw', () => {
  const ARWEAVE = 'ZnV0dXJlLW9mLXRoZS13ZWItMDEyMzQ1Njc4OWFiY2Q'

  it('reads ar://<id> and a bare id', () => {
    expect(readText('arw', `ar://${ARWEAVE}`)).toEqual(arweaveContent(ARWEAVE))
    expect(readText('arw', ARWEAVE)).toEqual(arweaveContent(ARWEAVE))
    expect(readText('arw', '_-'.repeat(21) + 'a')).toBeDefined()
  })

  it('refuses a wrong length, a wrong alphabet, padding, a path and another scheme', () => {
    for (const value of [ARWEAVE.slice(1), `${ARWEAVE}a`, `${ARWEAVE.slice(1)}+`, `${ARWEAVE.slice(1)}=`, `${ARWEAVE}/index.html`, ` ${ARWEAVE.slice(1)}`, `ar://${ARWEAVE}/index.html`, `arweave://${ARWEAVE}`, 'ar://']) {
      expect(readText('arw', value), value).toBeUndefined()
    }
  })
})

describe('a text record of magnet', () => {
  const HEX_V1 = '0123456789abcdef0123456789abcdef01234567'
  const HEX_V2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'
  const v1 = (infohash: string): RecordPointer => magnetContent(infohash, 1)
  const v2 = (infohash: string): RecordPointer => magnetContent(infohash, 2)

  it('reads a version 1 and a version 2 hash', () => {
    expect(readText('magnet', `magnet:?xt=urn:btih:${'0a'.repeat(20)}&dn=x`)).toEqual(v1('0a'.repeat(20)))
    expect(readText('magnet', `magnet:?xt=urn:btmh:1220${'0b'.repeat(32)}`)).toEqual(v2('0b'.repeat(32)))
    expect(readText('magnet', `magnet:?xt=urn:btih:${HEX_V1.toUpperCase()}`)).toEqual(v1(HEX_V1))
  })

  it('reads a version 1 hash in base32 as hex', () => {
    const bytes = Uint8Array.from({ length: 20 }, (_, i) => i)
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    let bits = ''
    for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
    const base32 = (bits.match(/.{5}/g) ?? []).map((group) => alphabet[parseInt(group, 2)]).join('')
    expect(base32).toHaveLength(32)
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    expect(readText('magnet', `magnet:?xt=urn:btih:${base32}`)).toEqual(v1(hex))
    expect(readText('magnet', `magnet:?xt=urn:btih:${base32.toLowerCase()}`)).toEqual(v1(hex))
  })

  it('refuses a value that is not a link, bad lengths, a wrong multihash prefix, bad characters and a missing xt', () => {
    for (const value of ['0a'.repeat(20), 'magnet:?dn=x', 'https://example.com', `magnet:?xt=urn:btih:${'0a'.repeat(19)}`, `magnet:?xt=urn:btih:${HEX_V1}0`, `magnet:?xt=urn:btih:${'g'.repeat(40)}`, `magnet:?xt=urn:btmh:${HEX_V2}`,
      `magnet:?xt=urn:btmh:1114${HEX_V2}`, `magnet:?xt=urn:btmh:1220${HEX_V2.slice(1)}`, 'magnet:?dn=name', `magnet:?xt=urn:sha1:${HEX_V1}`, `http://x/?xt=urn:btih:${HEX_V1}`, `magnet:xt=urn:btih:${HEX_V1}`, `MAGNET:?xt=urn:btih:${HEX_V1}`]) {
      expect(readText('magnet', value), value).toBeUndefined()
    }
  })

  it('ignores the other parameters and reads an encoded urn', () => {
    expect(readText('magnet', `magnet:?dn=a%20b&tr=udp%3A%2F%2Ft.example%3A80&xt=urn%3Abtih%3A${HEX_V1}&x.pe=1.2.3.4:5`)).toEqual(v1(HEX_V1))
  })

  it('takes the first of a hybrid link, and refuses two different hashes of one version', () => {
    expect(readText('magnet', `magnet:?xt=urn:btmh:1220${HEX_V2}&xt=urn:btih:${HEX_V1}`)).toEqual(v2(HEX_V2))
    expect(readText('magnet', `magnet:?xt=urn:btih:${HEX_V1}&xt=urn:btih:${'a'.repeat(40)}`)).toBeUndefined()
    expect(readText('magnet', `magnet:?xt=urn:btih:${HEX_V1}&xt=urn:btih:${HEX_V1}`)).toEqual(v1(HEX_V1))
  })

  it('refuses a link whose urn is malformed even when another is good', () => {
    expect(readText('magnet', `magnet:?xt=urn:btih:zz&xt=urn:btih:${HEX_V1}`)).toBeUndefined()
    expect(readText('magnet', 'magnet:?xt=urn:btih:%zz')).toBeUndefined()
  })
})

describe('a text record of ethfs', () => {
  const POINTER = `0x${'0a'.repeat(20)}`
  const HEX_V1 = '0123456789abcdef0123456789abcdef01234567'

  it('reads an address as the File it names, in lower case', () => {
    expect(readText('ethfs', `eth://${POINTER}`)).toEqual(ethfsFile(POINTER))
    expect(readText('ethfs', `eth://0x${'0A'.repeat(20)}`)).toEqual(ethfsFile(POINTER))
    expect(readText('ethfs', `eth://0x${HEX_V1.toUpperCase()}`)).toEqual(ethfsFile(`0x${HEX_V1}`))
  })

  it('refuses everything but that one form: a bare pointer, a filename, a path, a query, another scheme', () => {
    for (const value of [POINTER, '', 'eth://', 'eth://snake.svg', `eth://${POINTER}/`, `eth://${POINTER}/index.html`, `eth://${POINTER}?x=1`, `eth://${POINTER}#x`, `eth://${POINTER} `, ` eth://${POINTER}`, `eth://${POINTER}\n`, `ETH://${POINTER}`, `ethfs://${POINTER}`, `eth://${POINTER.slice(0, -1)}`, `eth://${POINTER}0`, `eth://${HEX_V1}`]) {
      expect(readText('ethfs', value), value).toBeUndefined()
    }
  })
})

describe('a text record of web3', () => {
  const ADDRESS = `0x${'0a'.repeat(20)}`
  const contract = (chain: string): RecordPointer => ({ kind: 'web3', address: ADDRESS, chain })

  it('reads the contract in either spelling a record has', () => {
    expect(readText('web3', ADDRESS)).toEqual(contract('eth'))
    expect(readText('web3', `eth:${ADDRESS}`)).toEqual(contract('eth'))
    expect(readText('web3', `1:${ADDRESS}`)).toEqual(contract('eth'))
    expect(readText('web3', `web3://0x${'0A'.repeat(20)}`)).toEqual(contract('eth'))
    expect(readText('web3', `es-m:${ADDRESS}`)).toEqual(contract('es-m'))
    expect(readText('web3', `333:${ADDRESS}`)).toEqual(contract('es-m'))
    expect(readText('web3', `web3://${ADDRESS}:333`)).toEqual(contract('es-m'))
  })

  it('keeps a contract on another chain with its chain, and refuses what is no contract', () => {
    expect(readText('web3', `oeth:${ADDRESS}`)).toEqual(contract('oeth'))
    expect(readText('web3', `web3://${ADDRESS}:10`)).toEqual(contract('10'))
    for (const value of ['', 'vitalik.eth', `web3://${ADDRESS}/x`, `web3://${ADDRESS}?x=1`, `${ADDRESS}0`, ` ${ADDRESS}`, `web3://${ADDRESS.slice(0, -1)}`, `web3://${ADDRESS}:01`, `01:${ADDRESS}`, `web3://eth:${ADDRESS}`, `${ADDRESS}:eth`]) {
      expect(readText('web3', value), value).toBeUndefined()
    }
  })
})

describe('a text record of https and http', () => {
  it('reads an absolute URL of the key\'s own scheme', () => {
    expect(readText('https', 'https://example.com/app/')).toEqual({ kind: 'url', scheme: 'https', url: 'https://example.com/app/' })
    expect(readText('https', 'https://Example.com')).toEqual({ kind: 'url', scheme: 'https', url: 'https://example.com/' })
    expect(readText('http', 'http://127.0.0.1:8080/x')).toEqual({ kind: 'url', scheme: 'http', url: 'http://127.0.0.1:8080/x' })
    expect(readText('https', 'https://example.com:8443/app/index.html')).toBeDefined()
    expect(readText('https', 'https://[::1]/')).toBeDefined()
  })

  it('refuses the other scheme, credentials, a query, a fragment, whitespace, a backslash, non-ASCII text and a bare host', () => {
    for (const [type, value] of [['https', 'http://example.com'], ['http', 'https://example.com'], ['https', 'https://u:p@example.com'], ['https', 'https://user@example.com'], ['https', 'https://@example.com'], ['https', 'https://example.com/?a=1'], ['https', 'https://example.com?'],
      ['https', 'https://example.com/#a'], ['https', 'https:///path'], ['https', 'https://'], ['https', 'example.com'], ['https', '//example.com'], ['https', 'ftp://example.com'], ['https', 'HTTPS://example.com'], ['https', 'ipfs://x'],
      ['https', 'https://example.com/a b'], ['https', 'https://exam\nple.com'], ['https', 'https://example.com\\evil'], ['https', 'https://exämple.com'], ['https', ' https://example.com']] as const) {
      expect(readText(type, value), value).toBeUndefined()
    }
  })
})

describe('the two records that are no type\'s', () => {
  const HASH = `sha256:${'cd'.repeat(32)}`

  it('reads a bundle hash, and refuses uppercase, a wrong length, no prefix and another algorithm', () => {
    expect(readText('ddoc', HASH)).toEqual({ kind: 'ddoc-root', bundleHash: HASH })
    for (const value of [HASH.toUpperCase(), HASH.slice(0, -1), 'cd'.repeat(32), `sha512:${'cd'.repeat(32)}`, `${HASH} `]) {
      expect(readText('ddoc', value), value).toBeUndefined()
    }
  })

  it('accepts what the broker pattern of a bundle hash accepts, and refuses what it refuses', () => {
    for (const value of [HASH, HASH.toUpperCase(), HASH.slice(0, -1), `sha512:${'cd'.repeat(32)}`]) {
      expect(readText('ddoc', value) !== undefined).toBe(BUNDLE_HASH_PATTERN.test(value))
    }
  })

  it('is a link for an https or http URL, a query and fragment included, and refuses every other scheme, credentials and unreadable text', () => {
    expect(readText('link', 'https://example.com/about?x=1#top')).toEqual({ kind: 'link', url: 'https://example.com/about?x=1#top' })
    expect(readText('link', 'http://example.com')).toEqual({ kind: 'link', url: 'http://example.com/' })
    for (const value of ['javascript:alert(1)', 'data:text/html,x', 'ipfs://x', 'file:///etc/passwd', 'ftp://example.com', 'https://u:p@example.com', 'example.com', 'https://exa mple.com', 'https:\\\\example.com']) {
      expect(readText('link', value), value).toBeUndefined()
    }
  })

  it('is read for no other type word', () => {
    expect(readText('gopher', 'https://example.com')).toBeUndefined()
    expect(readText('constructor', 'x')).toBeUndefined()
    expect(readText('__proto__', 'x')).toBeUndefined()
  })
})

describe('a text record of any type', () => {
  it('reads nothing from an empty value or one over the cap', () => {
    expect(readText('ipfs', '')).toBeUndefined()
    expect(readText('link', `https://example.com/${'a'.repeat(MAX_TEXT_RECORD_LENGTH)}`)).toBeUndefined()
    const atCap = `https://example.com/${'a'.repeat(MAX_TEXT_RECORD_LENGTH - 20)}`
    expect(atCap).toHaveLength(MAX_TEXT_RECORD_LENGTH)
    expect(readText('link', atCap)).toBeDefined()
  })
})

describe('the DNSLink namespaces', () => {
  const ID = 'ZnV0dXJlLW9mLXRoZS13ZWItMDEyMzQ1Njc4OWFiY2Q'
  const HEX_V1 = '0123456789abcdef0123456789abcdef01234567'
  const HEX_V2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'
  const CID_TEXT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

  it('give ipfs for /ipfs/ and /ipns/ values', () => {
    expect(dnslinkTypeOf(`/ipfs/${CID_TEXT}`)).toBe('ipfs')
    expect(dnslinkTypeOf('/ipns/docs.example')).toBe('ipfs')
  })

  it('give arw for an id, and nothing for any other id', () => {
    expect(dnslinkTypeOf(`/arw/${ID}`)).toBe('arw')
    expect(dnslinkTypeOf(`/arw/${ID.slice(1)}`)).toBeUndefined()
    expect(dnslinkTypeOf('/arw/')).toBeUndefined()
    expect(dnslinkTypeOf(`/arw/${ID}/index.html`)).toBeUndefined()
  })

  it('give magnet for a v1 or v2 hash, whole urn or bare, and nothing for a bad one', () => {
    expect(dnslinkTypeOf(`/magnet/urn:btih:${HEX_V1}`)).toBe('magnet')
    expect(dnslinkTypeOf(`/magnet/${HEX_V1}`)).toBe('magnet')
    expect(dnslinkTypeOf(`/magnet/urn:btmh:1220${HEX_V2}`)).toBe('magnet')
    expect(dnslinkTypeOf(`/magnet/1220${HEX_V2}`)).toBe('magnet')
    expect(dnslinkTypeOf(`/magnet/URN:BTIH:${HEX_V1.toUpperCase()}`)).toBe('magnet')
    expect(dnslinkTypeOf(`/magnet/${HEX_V1.slice(1)}`)).toBeUndefined()
    expect(dnslinkTypeOf(`/magnet/urn:btih:${HEX_V1}&xt=urn:btih:${HEX_V1}`)).toBeUndefined()
    expect(dnslinkTypeOf(`/magnet/${HEX_V2}`)).toBeUndefined()
    expect(dnslinkTypeOf('/magnet/')).toBeUndefined()
  })

  it('ignore every other namespace, and a value with no namespace', () => {
    for (const value of ['/bzz/abc', '/ipld/x', 'ipfs/x', '/IPFS/x', 'https://example.com', '', '/']) expect(dnslinkTypeOf(value), value).toBeUndefined()
  })
})

describe('a resolver\'s default', () => {
  const CID_TEXT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const kind = (protocol: string, value: string): string | undefined => readDefault(protocol, value)?.kind

  it('takes the default only as the pointer a contenthash can be, or a contract', () => {
    expect(readDefault('ipfs', `ipfs://${CID_TEXT}`)).toEqual(ipfsContent(CID_TEXT))
    expect(kind('ipns', 'ipns://docs.example')).toBe('dnslink')
    expect(kind('arw', `ar://${'A'.repeat(43)}`)).toBe('content')
    // Kinds a text record may name but a contenthash cannot, and a value that is not the protocol's own form.
    for (const [protocol, value] of [['magnet', `magnet:?xt=urn:btih:${'0a'.repeat(20)}`], ['https', 'https://site.example/'], ['ddoc', `sha256:${'ab'.repeat(32)}`], ['ipfs', 'https://site.example/'], ['ipfs', `ipns://${CID_TEXT}`], ['ipfs', `/ipfs/${CID_TEXT}`],
      ['ipfs', CID_TEXT], ['bzz', `bzz://${'ab'.repeat(64)}`], ['nothing', 'ipfs://x']] as const) {
      expect(readDefault(protocol, value), `${protocol} ${value}`).toBeUndefined()
    }
  })

  it('takes a file as the default, written as `eth` with an address, and no other value as that protocol', () => {
    const file = `0x${'ab'.repeat(20)}`
    expect(readDefault('eth', `eth://${file}`)).toEqual(ethfsFile(file))
    expect(readDefault('eth', `ipfs://${CID_TEXT}`)).toBeUndefined()
    expect(readDefault('eth', 'eth://not-an-address')).toBeUndefined()
  })

  it('takes a contract as the default in the form its protocol writes, and keeps one on another chain with its chain', () => {
    const address = `0x${'ab'.repeat(20)}`
    expect(readDefault('web3', `web3://${address}`)).toEqual({ kind: 'web3', address, chain: 'eth' })
    expect(readDefault('web3', `web3://${address}:333`)).toEqual({ kind: 'web3', address, chain: 'es-m' })
    expect(readDefault('web3', `web3://${address}:10`)).toEqual({ kind: 'web3', address, chain: '10' })
    for (const value of ['vitalik.eth', `web3://${address}/index.html`, `web3://${address}?x=1`, '', `web3://${address.slice(0, -1)}`, address]) {
      expect(readDefault('web3', value), value).toBeUndefined()
    }
  })

  it('reads a contenthash a resolver stored as the chain does', () => {
    const file = `0x${'ab'.repeat(20)}`
    expect(readContenthash(text(`eth://${file}`))).toEqual(ethfsFile(file))
  })
})

describe('a bare value, as an address typed after a scheme writes it', () => {
  const cid = dagPb.toString()
  const key = 'k51qzi5uqu5dhhewuej9j91t82l1czvjpyka2sg2amb9avxvyatzk548lxx2ur'
  const reference = 'ab'.repeat(32)
  const ARWEAVE = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
  const HEX_V1 = '0123456789abcdef0123456789abcdef01234567'
  const HEX_V2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'

  it('is content in the spelling of its type, a CID in any base as CIDv1', () => {
    expect(contentOf('ipfs', cid)).toEqual(ipfsContent(cid))
    expect(contentOf('ipfs', CID.createV0(content).toString())).toEqual(ipfsContent(CID.createV0(content).toV1().toString()))
    expect(contentOf('ipfs', dagPb.toString(base36))).toEqual(ipfsContent(cid))
    expect(contentOf('bzz', reference)).toEqual(swarmContent(referenceCid(reference)))
    expect(contentOf('bzz', reference.toUpperCase())).toEqual(swarmContent(referenceCid(reference)))
    expect(contentOf('bzz', referenceCid(reference))).toEqual(swarmContent(referenceCid(reference)))
    expect(contentOf('arw', ARWEAVE)).toEqual(arweaveContent(ARWEAVE))
  })

  it('is a hash, bare or in a link, of a torrent', () => {
    const v1 = magnetContent(HEX_V1, 1)
    const v2 = magnetContent(HEX_V2, 2)
    expect(contentOf('magnet', HEX_V1)).toEqual(v1)
    expect(contentOf('magnet', `btih:${HEX_V1}`)).toEqual(v1)
    expect(contentOf('magnet', `btmh:1220${HEX_V2}`)).toEqual(v2)
    expect(contentOf('magnet', `magnet:?xt=urn:btih:${HEX_V1}&tr=udp%3A%2F%2Ft.example`)).toEqual(v1)
    expect(contentOf('magnet', `magnet:?xt=urn:btmh:1220${HEX_V2}`)).toEqual(v2)
    for (const value of [`1220${HEX_V2}`, HEX_V2, `btmh:${HEX_V2}`, `btih:${HEX_V1.slice(1)}`, `${HEX_V1}0`, 'magnet:?dn=x', '', 'urn:btih:abc']) expect(contentOf('magnet', value), value).toBeUndefined()
  })

  it('is no content when it holds a key, a name, a path, the wrong spelling or no spelling at all', () => {
    for (const [type, value] of [['ipfs', key], ['ipfs', 'docs.example'], ['ipfs', `${cid}/index.html`], ['ipfs', 'nonsense!'], ['ipfs', reference], ['ipfs', ''], ['ipfs', 'a'.repeat(129)], ['bzz', cid], ['bzz', reference.slice(1)], ['arw', cid], ['arw', `${ARWEAVE}x`],
      ['ethfs', `0x${'ab'.repeat(20)}`], ['ethfs', 'ab'.repeat(20)], ['https', 'https://example.com'], ['web3', `0x${'ab'.repeat(20)}`], ['gopher', cid]] as const) {
      expect(contentOf(type, value), `${type} ${value}`).toBeUndefined()
    }
  })

  it('is a key in the key spelling of the type that has one, never content, a DNS name or a path', () => {
    expect(keyOf('ipfs', key)).toEqual(ipnsKey(key))
    expect(keyOf('ipfs', CID.createV1(LIBP2P_KEY, ed25519Key).toString())).toEqual(ipnsKey(keyName))
    expect(keyOf('ipfs', base58btc.baseEncode(ed25519Key.bytes))).toEqual(ipnsKey(keyName))
    for (const [type, value] of [['ipfs', cid], ['ipfs', 'docs.example'], ['ipfs', `${key}/x`], ['ipfs', 'nonsense!'], ['ipfs', ''], ['bzz', key], ['arw', key], ['gopher', key]] as const) {
      expect(keyOf(type, value), `${type} ${value}`).toBeUndefined()
    }
  })
})

describe('writing a pointer as a resolver\'s answer does', () => {
  const CID_TEXT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const reference = 'ab'.repeat(32)
  const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
  const address = `0x${'ab'.repeat(20)}`
  const written = (pointer: ContentPointer): { readonly protocol: string, readonly value: string } | undefined => writtenOf(pointer)

  it('gives the protocol and the address a person reads', () => {
    expect(written(ipfsContent(CID_TEXT))).toEqual({ protocol: 'ipfs', value: `ipfs://${CID_TEXT}` })
    expect(written(ipnsKey(KEY))).toEqual({ protocol: 'ipns', value: `ipns://${KEY}` })
    expect(written(dnslinkName('docs.example'))).toEqual({ protocol: 'ipns', value: 'ipns://docs.example' })
    expect(written(swarmContent(referenceCid(reference)))).toEqual({ protocol: 'bzz', value: `bzz://${reference}` })
    expect(written(arweaveContent('A'.repeat(43)))).toEqual({ protocol: 'arw', value: `ar://${'A'.repeat(43)}` })
    expect(written(magnetContent('0a'.repeat(20), 1))).toEqual({ protocol: 'magnet', value: `magnet:?xt=urn:btih:${'0a'.repeat(20)}` })
    expect(written(magnetContent('0b'.repeat(32), 2))).toEqual({ protocol: 'magnet', value: `magnet:?xt=urn:btmh:1220${'0b'.repeat(32)}` })
    expect(written(ethfsFile(address))).toEqual({ protocol: 'eth', value: `eth://${address}` })
    expect(written({ kind: 'web3', address, chain: 'eth' })).toEqual({ protocol: 'web3', value: `web3://${address}` })
    expect(written({ kind: 'web3', address, chain: 'es-m' })).toEqual({ protocol: 'web3', value: `web3://${address}:es-m` })
    expect(written({ kind: 'url', scheme: 'https', url: 'https://example.com/' })).toEqual({ protocol: 'https', value: 'https://example.com/' })
    expect(written({ kind: 'ddoc-root', bundleHash: `sha256:${'ab'.repeat(32)}` })).toEqual({ protocol: 'ddoc', value: `sha256:${'ab'.repeat(32)}` })
  })

  it('gives nothing for a link, an unsupported record, and a swarm id that is no keccak reference', () => {
    expect(written({ kind: 'link', url: 'https://example.com/' })).toBeUndefined()
    expect(written({ kind: 'unsupported', protocol: 'unknown' })).toBeUndefined()
    expect(written(swarmContent(dagPb.toString()))).toBeUndefined()
    expect(written(swarmContent('not a cid'))).toBeUndefined()
  })

  it('reads again what it wrote, for every record it writes', () => {
    for (const value of [`ipfs://${CID_TEXT}`, `ipns://${KEY}`, 'ipns://docs.example', `bzz://${reference}`, `ar://${'A'.repeat(43)}`, `magnet:?xt=urn:btih:${'0a'.repeat(20)}`, `magnet:?xt=urn:btmh:1220${'0b'.repeat(32)}`, `eth://${address}`, `web3://${address}`, `web3://${address}:es-m`]) {
      const pointer = readText(RECORD_TYPES.find((type) => (type.text ?? []).some((form) => value.startsWith(form.prefixes[0] as string)))?.recordType ?? '', value)
      expect(pointer, value).toBeDefined()
      expect(writtenOf(pointer as RecordPointer)?.value, value).toBe(value)
    }
  })
})

describe('every identity the codec reads', () => {
  it('is an identifier its record type lists, in a form its record fixes', () => {
    const samples: ReadonlyArray<readonly [string, RecordPointer | undefined]> = [
      ['ipfs', readText('ipfs', dagPb.toString())], ['bzz', readText('bzz', 'ab'.repeat(32))], ['arw', readText('arw', 'A'.repeat(43))], ['ethfs', readText('ethfs', `eth://0x${'ab'.repeat(20)}`)],
      ['magnet', readText('magnet', `magnet:?xt=urn:btih:${'0a'.repeat(20)}`)], ['magnet', readText('magnet', `magnet:?xt=urn:btmh:1220${'0b'.repeat(32)}`)]
    ]
    for (const [type, pointer] of samples) {
      expect(pointer?.kind, type).toBe('content')
      const form = matchIdentifier(recordTypeDefinition(type) as NonNullable<ReturnType<typeof recordTypeDefinition>>, (pointer as Extract<RecordPointer, { kind: 'content' }>).identity)
      expect(form?.fixedByRecord, type).toBe(true)
    }
  })
})

describe('what the types say about the records of their own', () => {
  it('says which type reads a DNS name: the one whose text form reads a key or a DNS name', () => {
    expect(RECORD_TYPES.filter((type) => readsDnsNames(type.recordType)).map((type) => type.recordType)).toEqual(['ipfs'])
    expect(readsDnsNames('nosuch')).toBe(false)
    expect(readsDnsNames('')).toBe(false)
  })

  it('gives the contenthash code of the content and of the key a type reads, and none for a type with no such code', () => {
    expect(contenthashCodeOf('ipfs', 'content')).toBe(0xe3)
    expect(contenthashCodeOf('ipfs', 'key-or-dns')).toBe(0xe5)
    expect(contenthashCodeOf('bzz', 'content')).toBe(0xe4)
    expect(contenthashCodeOf('arw', 'content')).toBe(0xb29910)
    expect(contenthashCodeOf('bzz', 'key-or-dns')).toBeUndefined()
    expect(contenthashCodeOf('magnet', 'content')).toBeUndefined()
    expect(contenthashCodeOf('ethfs', 'content')).toBeUndefined()
    expect(contenthashCodeOf('nosuch', 'content')).toBeUndefined()
  })

  it('gives the codec of the keys of a type that has them', () => {
    expect(keyCodecOf('ipfs')).toBe(LIBP2P_KEY)
    for (const type of ['bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'nosuch']) expect(keyCodecOf(type), type).toBeUndefined()
  })
})
