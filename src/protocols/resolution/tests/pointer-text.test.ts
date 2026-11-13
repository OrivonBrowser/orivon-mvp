import { describe, expect, it } from 'vitest'
import { dnslinkRecordType, isAbsoluteUrlOf, parseArweaveId, parseDdocTxt, parseEthUrl, parseMagnet, parseWeb3Target, shortDnslinkValue } from '../pointer-text.js'

const ID = 'ZnV0dXJlLW9mLXRoZS13ZWItMDEyMzQ1Njc4OWFiY2Q'
const HEX_V1 = '0123456789abcdef0123456789abcdef01234567'
const HEX_V2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'

describe('parseArweaveId', () => {
  it('accepts exactly 43 base64url characters', () => {
    expect(ID).toHaveLength(43)
    expect(parseArweaveId(ID)).toBe(ID)
    expect(parseArweaveId('_-'.repeat(21) + 'a')).toBeDefined()
  })

  it('refuses a wrong length, a wrong alphabet, padding, a path and whitespace', () => {
    expect(parseArweaveId(ID.slice(1))).toBeUndefined()
    expect(parseArweaveId(`${ID}a`)).toBeUndefined()
    expect(parseArweaveId(`${ID.slice(1)}+`)).toBeUndefined()
    expect(parseArweaveId(`${ID.slice(1)}=`)).toBeUndefined()
    expect(parseArweaveId(`${ID}/index.html`)).toBeUndefined()
    expect(parseArweaveId(` ${ID.slice(1)}`)).toBeUndefined()
    expect(parseArweaveId('')).toBeUndefined()
  })
})

describe('parseEthUrl', () => {
  const POINTER = `0x${HEX_V1}`

  it('reads eth:// and the 40 hexadecimal digits of a File pointer, in lower case', () => {
    expect(parseEthUrl(`eth://${POINTER}`)).toBe(POINTER)
    expect(parseEthUrl(`eth://0x${HEX_V1.toUpperCase()}`)).toBe(POINTER)
  })

  it('refuses a filename, a path, a query, a fragment, a short or long pointer, another scheme and a space', () => {
    for (const value of ['', 'eth://', 'eth://snake.svg', `eth://${POINTER}/`, `eth://${POINTER}/a`, `eth://${POINTER}?a`, `eth://${POINTER}#a`, `eth://${POINTER.slice(0, -1)}`, `eth://${POINTER}0`, `eth://${HEX_V1}`, `ETH://${POINTER}`, `ethfs://${POINTER}`, `eth://${POINTER} `, `eth://${POINTER}\n`]) {
      expect(parseEthUrl(value), JSON.stringify(value)).toBeUndefined()
    }
  })
})

describe('parseWeb3Target', () => {
  const ADDRESS = `0x${'ab'.repeat(20)}`

  it('reads the contract of ERC-6821 in each spelling a record has, in lower case, on Ethereum when no chain is named', () => {
    for (const value of [ADDRESS, ADDRESS.toUpperCase().replace('0X', '0x'), `eth:${ADDRESS}`, `ETH:${ADDRESS}`, `web3://${ADDRESS}`, `web3://${ADDRESS}:1`, `web3://${ADDRESS}:eth`]) {
      expect(parseWeb3Target(value), value).toEqual({ address: ADDRESS, chain: 'eth' })
    }
  })

  it('reads a contract that keeps its files in EthStorage as its own chain', () => {
    for (const value of [`es-m:${ADDRESS}`, `web3://${ADDRESS}:333`, `web3://${ADDRESS}:es-m`]) {
      expect(parseWeb3Target(value), value).toEqual({ address: ADDRESS, chain: 'es-m' })
    }
  })

  it('keeps the chain of a contract on any other as written in lower case, for the words of a refusal, and a name that is a property of every object is only a label', () => {
    expect(parseWeb3Target(`oeth:${ADDRESS}`)).toEqual({ address: ADDRESS, chain: 'oeth' })
    expect(parseWeb3Target(`web3://${ADDRESS}:10`)).toEqual({ address: ADDRESS, chain: '10' })
    expect(parseWeb3Target(`Base:${ADDRESS}`)).toEqual({ address: ADDRESS, chain: 'base' })
    expect(parseWeb3Target(`constructor:${ADDRESS}`)).toEqual({ address: ADDRESS, chain: 'constructor' })
  })

  it('refuses everything else: a name, a path, a query, a short address, spaces, a leading zero chain', () => {
    for (const value of ['', 'vitalik.eth', `web3://${ADDRESS}/`, `web3://${ADDRESS}/index.html`, `web3://${ADDRESS}?x=1`, `web3://${ADDRESS}#x`, `web3://${ADDRESS.slice(0, -1)}`, `${ADDRESS}0`, ` ${ADDRESS}`, `${ADDRESS} `, `web3://${ADDRESS}:`, `web3://${ADDRESS}:01`, `web3://${ADDRESS}:1:2`, `Web3://${ADDRESS}`, `:${ADDRESS}`, `a b:${ADDRESS}`]) {
      expect(parseWeb3Target(value), value).toBeUndefined()
    }
  })
})

describe('parseMagnet', () => {
  it('reads a version 1 info-hash in hex, in lowercase', () => {
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX_V1}`)).toEqual({ infohash: HEX_V1, version: 1 })
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX_V1.toUpperCase()}`)).toEqual({ infohash: HEX_V1, version: 1 })
  })

  it('reads a version 1 info-hash in base32 as hex', () => {
    // RFC 4648: "MZXW6YTBOI======" is "foobar"; twenty bytes of 0x00 .. 0x13 make the vector below.
    const bytes = Uint8Array.from({ length: 20 }, (_, i) => i)
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    let bits = ''
    for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
    const base32 = (bits.match(/.{5}/g) ?? []).map((group) => alphabet[parseInt(group, 2)]).join('')
    expect(base32).toHaveLength(32)
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    expect(parseMagnet(`magnet:?xt=urn:btih:${base32}`)).toEqual({ infohash: hex, version: 1 })
    expect(parseMagnet(`magnet:?xt=urn:btih:${base32.toLowerCase()}`)).toEqual({ infohash: hex, version: 1 })
  })

  it('reads a version 2 multihash of SHA-256', () => {
    expect(parseMagnet(`magnet:?xt=urn:btmh:1220${HEX_V2}`)).toEqual({ infohash: HEX_V2, version: 2 })
  })

  it('refuses bad lengths, a wrong multihash prefix, bad characters and a missing xt', () => {
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX_V1.slice(1)}`)).toBeUndefined()
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX_V1}0`)).toBeUndefined()
    expect(parseMagnet(`magnet:?xt=urn:btih:${'g'.repeat(40)}`)).toBeUndefined()
    expect(parseMagnet(`magnet:?xt=urn:btmh:${HEX_V2}`)).toBeUndefined()
    expect(parseMagnet(`magnet:?xt=urn:btmh:1114${HEX_V2}`)).toBeUndefined()
    expect(parseMagnet(`magnet:?xt=urn:btmh:1220${HEX_V2.slice(1)}`)).toBeUndefined()
    expect(parseMagnet('magnet:?dn=name')).toBeUndefined()
    expect(parseMagnet(`magnet:?xt=urn:sha1:${HEX_V1}`)).toBeUndefined()
    expect(parseMagnet(`http://x/?xt=urn:btih:${HEX_V1}`)).toBeUndefined()
    expect(parseMagnet(`magnet:xt=urn:btih:${HEX_V1}`)).toBeUndefined()
  })

  it('ignores the other parameters and reads an encoded urn', () => {
    expect(parseMagnet(`magnet:?dn=a%20b&tr=udp%3A%2F%2Ft.example%3A80&xt=urn%3Abtih%3A${HEX_V1}&x.pe=1.2.3.4:5`)).toEqual({ infohash: HEX_V1, version: 1 })
  })

  it('takes the first of a hybrid link, and refuses two different hashes of one version', () => {
    expect(parseMagnet(`magnet:?xt=urn:btmh:1220${HEX_V2}&xt=urn:btih:${HEX_V1}`)).toEqual({ infohash: HEX_V2, version: 2 })
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX_V1}&xt=urn:btih:${'a'.repeat(40)}`)).toBeUndefined()
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX_V1}&xt=urn:btih:${HEX_V1}`)).toEqual({ infohash: HEX_V1, version: 1 })
  })

  it('refuses a link whose urn is malformed even when another is good', () => {
    expect(parseMagnet(`magnet:?xt=urn:btih:zz&xt=urn:btih:${HEX_V1}`)).toBeUndefined()
    expect(parseMagnet('magnet:?xt=urn:btih:%zz')).toBeUndefined()
  })
})

describe('isAbsoluteUrlOf', () => {
  it('accepts a host, a port and a path of the named scheme', () => {
    expect(isAbsoluteUrlOf('https://example.com', 'https')).toBe(true)
    expect(isAbsoluteUrlOf('https://example.com:8443/app/index.html', 'https')).toBe(true)
    expect(isAbsoluteUrlOf('http://127.0.0.1:9000/', 'http')).toBe(true)
    expect(isAbsoluteUrlOf('https://[::1]/', 'https')).toBe(true)
  })

  it('refuses the other scheme, a relative or schemeless value and other protocols', () => {
    expect(isAbsoluteUrlOf('http://example.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://example.com', 'http')).toBe(false)
    expect(isAbsoluteUrlOf('example.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('//example.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('ftp://example.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('HTTPS://example.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('', 'https')).toBe(false)
  })

  it('refuses credentials, a query, a fragment and an empty host', () => {
    expect(isAbsoluteUrlOf('https://user@example.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://user:pass@example.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://@example.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://example.com/?a=1', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://example.com?', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://example.com/#top', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https:///path', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://', 'https')).toBe(false)
  })

  it('refuses whitespace, control characters, backslashes and non-ASCII text', () => {
    expect(isAbsoluteUrlOf('https://example.com/a b', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://exam\nple.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://example.com\\evil', 'https')).toBe(false)
    expect(isAbsoluteUrlOf('https://exämple.com', 'https')).toBe(false)
    expect(isAbsoluteUrlOf(' https://example.com', 'https')).toBe(false)
  })
})

describe('dnslinkRecordType', () => {
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

  it('gives ipfs for /ipfs/ and /ipns/ values', () => {
    expect(dnslinkRecordType(`/ipfs/${CID}`)).toBe('ipfs')
    expect(dnslinkRecordType('/ipns/docs.example')).toBe('ipfs')
  })

  it('gives arw for an Arweave id, and nothing for any other id', () => {
    expect(dnslinkRecordType(`/arw/${ID}`)).toBe('arw')
    expect(dnslinkRecordType(`/arw/${ID.slice(1)}`)).toBeUndefined()
    expect(dnslinkRecordType('/arw/')).toBeUndefined()
    expect(dnslinkRecordType(`/arw/${ID}/index.html`)).toBeUndefined()
  })

  it('gives magnet for a v1 or v2 hash, whole urn or bare, and nothing for a bad one', () => {
    expect(dnslinkRecordType(`/magnet/urn:btih:${HEX_V1}`)).toBe('magnet')
    expect(dnslinkRecordType(`/magnet/${HEX_V1}`)).toBe('magnet')
    expect(dnslinkRecordType(`/magnet/urn:btmh:1220${HEX_V2}`)).toBe('magnet')
    expect(dnslinkRecordType(`/magnet/1220${HEX_V2}`)).toBe('magnet')
    expect(dnslinkRecordType(`/magnet/${HEX_V1.slice(1)}`)).toBeUndefined()
    expect(dnslinkRecordType(`/magnet/urn:btih:${HEX_V1}&xt=urn:btih:${HEX_V1}`)).toBeUndefined()
    expect(dnslinkRecordType(`/magnet/${HEX_V2}`)).toBeUndefined()
    expect(dnslinkRecordType('/magnet/')).toBeUndefined()
  })

  it('ignores every other namespace, and a value with no namespace', () => {
    for (const value of ['/bzz/abc', '/ipld/x', 'ipfs/x', '/IPFS/x', 'https://example.com', '', '/']) expect(dnslinkRecordType(value)).toBeUndefined()
  })
})

describe('parseDdocTxt', () => {
  const HASH = 'ab'.repeat(32)

  it('reads a version and the bundle hash of 64 hex digits, lowercased', () => {
    expect(parseDdocTxt(`DDOC=0/${HASH}`)).toEqual({ version: 0, bundleHash: `sha256:${HASH}` })
    expect(parseDdocTxt(`DDOC=12/${HASH.toUpperCase()}`)).toEqual({ version: 12, bundleHash: `sha256:${HASH}` })
    expect(parseDdocTxt(`  DDOC=2147483647/${HASH}\n`)).toEqual({ version: 2_147_483_647, bundleHash: `sha256:${HASH}` })
  })

  it.each([
    ['63 digits', `DDOC=0/${HASH.slice(1)}`],
    ['65 digits', `DDOC=0/${HASH}0`],
    ['non-hex', `DDOC=0/${'g'.repeat(64)}`],
    ['no version', `DDOC=/${HASH}`],
    ['a signed version', `DDOC=+1/${HASH}`],
    ['a negative version', `DDOC=-1/${HASH}`],
    ['a leading-zero version', `DDOC=01/${HASH}`],
    ['a version past 2^31-1', `DDOC=2147483648/${HASH}`],
    ['a version of 11 digits', `DDOC=10000000000/${HASH}`],
    ['a fractional version', `DDOC=1.5/${HASH}`],
    ['a lowercase prefix', `ddoc=0/${HASH}`],
    ['trailing text', `DDOC=0/${HASH} extra`],
    ['trailing slash text', `DDOC=0/${HASH}/index`],
    ['no slash', `DDOC=0${HASH}`],
    ['a space inside', `DDOC= 0/${HASH}`],
    ['a sha256: prefix', `DDOC=0/sha256:${HASH}`],
    ['nothing', '']
  ])('refuses %s', (_what, text) => {
    expect(parseDdocTxt(text)).toBeUndefined()
  })
})

describe('shortDnslinkValue', () => {
  it('keeps a short value and cuts a long one to its first 12 and last 4 characters', () => {
    expect(shortDnslinkValue('/ipns/a.b')).toBe('/ipns/a.b')
    expect(shortDnslinkValue('/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')).toBe('/ipfs/bafybe\u2026bzdi')
    expect(shortDnslinkValue('1234567890123456')).toBe('1234567890123456')
  })
})
