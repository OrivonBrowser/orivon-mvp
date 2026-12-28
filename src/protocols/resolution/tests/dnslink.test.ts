import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { recordAddressOf } from '../record-address.js'
import { base36 } from 'multiformats/bases/base36'
import * as Digest from 'multiformats/hashes/digest'
import { ddocTxtOf, dnslinkRecords, dnslinkValues, MAX_DNSLINK_VALUES, resolveDnslink } from '../dnslink.js'
import type { ResolveTxt } from '../dnslink.js'
import { dnslinkName } from './content-pointers.test-helpers.js'

const signal = new AbortController().signal

// Distinct CIDs that parse, one per index: an identity multihash of one byte.
const cidAt = (i: number): string => CID.createV1(0x55, Digest.create(0x00, new Uint8Array([i]))).toString()
const ipfsAt = (i: number): string => `/ipfs/${cidAt(i)}`
const [V1, V2, V3] = [ipfsAt(1), ipfsAt(2), ipfsAt(3)].sort() as [string, string, string]

describe('a domain the lookup refuses', () => {
  /** A lookup that is never asked about a name ending `.tunnelled`, as the verifier host's is while that domain is found for a proxy; `asked` is what reached it. */
  function refusing (answer: string[][] = [['dnslink=/ipfs/a']]): { readonly txt: ResolveTxt, readonly asked: string[] } {
    const asked: string[] = []
    const txt = Object.assign(async (name: string): Promise<string[][]> => { asked.push(name); return answer }, { refuses: (domain: string) => domain.toLowerCase().replace(/\.$/, '').endsWith('.tunnelled') })
    return { txt, asked }
  }

  it('is refused by resolveDnslink and dnslinkValues before any resolver is asked for its record', async () => {
    const { txt, asked } = refusing()
    await expect(resolveDnslink('shop.tunnelled', txt, new AbortController().signal)).rejects.toMatchObject({ failure: 'invalid-name' })
    await expect(dnslinkValues('SHOP.tunnelled.', txt, signal)).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked).toEqual([])
  })

  it('has no DDOC record asked for either', async () => {
    const { txt, asked } = refusing([[`DDOC=0/${'a'.repeat(64)}`]])
    expect(await ddocTxtOf('shop.tunnelled', txt, signal)).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('leaves every other domain to the lookup, and a lookup that names no refusal refuses none', async () => {
    const { txt, asked } = refusing([[`dnslink=${V1}`]])
    expect(await dnslinkValues('shop.example', txt, signal)).toEqual([V1])
    expect(asked).toEqual(['_dnslink.shop.example'])
    const plain: string[] = []
    expect(await dnslinkValues('shop.tunnelled', async (name) => { plain.push(name); return [[`dnslink=${V1}`]] }, signal)).toEqual([V1])
    expect(plain).toEqual(['_dnslink.shop.tunnelled'])
  })
})

describe('resolveDnslink', () => {
  it('joins split strings, ignores other TXT records, and takes the first value in order', async () => {
    const txt = async (): Promise<string[][]> => [['v=spf1'], ['dnslink=/ipns/', 'b.example'], [`dnslink=${V1}`]]
    expect(await resolveDnslink('app.example', txt, signal)).toBe(V1)
  })

  it('still picks the first /ipfs/ or /ipns/ value, past values of other namespaces that sort before it', async () => {
    const txt = async (): Promise<string[][]> => [[`dnslink=/arw/${'a'.repeat(43)}`], ['dnslink=/ipns/b.example'], [`dnslink=${V3}`], ['dnslink=/magnet/x']]
    expect(await resolveDnslink('app.example', txt, signal)).toBe(V3 < '/ipns/b.example' ? V3 : '/ipns/b.example')
  })

  it('is not found when no value is IPFS content', async () => {
    await expect(resolveDnslink('a.example', async () => [[`dnslink=/arw/${'a'.repeat(43)}`]], signal)).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('asks for the _dnslink subdomain', async () => {
    const asked: string[] = []
    await resolveDnslink('app.example', async (name) => { asked.push(name); return [[`dnslink=${V1}`]] }, signal)
    expect(asked).toEqual(['_dnslink.app.example'])
  })

  it('is not found without a DNSLink, and unavailable when DNS fails', async () => {
    await expect(resolveDnslink('a.example', async () => [['other']], signal)).rejects.toMatchObject({ failure: 'not-found' })
    await expect(resolveDnslink('a.example', async () => { throw new Error('SERVFAIL') }, signal)).rejects.toMatchObject({ failure: 'unavailable' })
  })
})

describe('dnslinkValues', () => {
  const answer = (...records: string[][]) => async (): Promise<string[][]> => records

  it('keeps every usable value, trimmed, deduplicated and sorted, whatever its namespace, and none that names nothing', async () => {
    const arweave = `/arw/${'A'.repeat(43)}`
    const magnet = `/magnet/${'ab'.repeat(20)}`
    const txt = answer([`dnslink=${V2}`], ['v=spf1'], [`dnslink= ${arweave} `], [`dnslink=${V1}`], [`dnslink=${V2}`], ['dnslink=/ipns/', 'c.example'], ['dnslink=/arw/x'], [`dnslink=${magnet}`], ['dnslink=/bzz/q'], [`other=${V3}`])
    expect(await dnslinkValues('app.example', txt, signal)).toEqual([arweave, V1, V2, '/ipns/c.example', magnet].sort())
  })

  it('asks for the _dnslink subdomain only', async () => {
    const asked: string[] = []
    await dnslinkValues('app.example', async (name) => { asked.push(name); return [[`dnslink=${V1}`]] }, signal)
    expect(asked).toEqual(['_dnslink.app.example'])
  })

  it('keeps at most 8 values, the first 8 in sort order', async () => {
    const all = Array.from({ length: 12 }, (_, i) => ipfsAt(i + 10))
    const values = await dnslinkValues('app.example', answer(...all.map((v) => [`dnslink=${v}`]).reverse()), signal)
    expect(MAX_DNSLINK_VALUES).toBe(8)
    expect(values).toEqual([...all].sort().slice(0, 8))
  })

  it('counts only usable values toward the cap: eight ignored values sorting first hide nothing', async () => {
    const ignored = Array.from({ length: 8 }, (_, i) => [`dnslink=/arw/x${i}`])
    const txt = answer(...ignored, ['dnslink=/bzz/q'], [`dnslink=${V1}`])
    expect(await dnslinkValues('app.example', txt, signal)).toEqual([V1])
    expect(await resolveDnslink('app.example', txt, signal)).toBe(V1)
  })

  it('does not count an IPFS value this build cannot follow: eight subpaths sorting first hide the bare value', async () => {
    const subpaths = Array.from({ length: 8 }, (_, i) => [`dnslink=${ipfsAt(i + 20)}/sub`])
    const txt = answer(...subpaths, ['dnslink=/ipfs/notacid'], ['dnslink=/ipns/localhost'], [`dnslink=${V1}`])
    expect(await dnslinkValues('app.example', txt, signal)).toEqual([V1])
    expect(await resolveDnslink('app.example', txt, signal)).toBe(V1)
  })

  it('drops a value past 2048 characters, an empty one, and one with whitespace or non-ASCII inside', async () => {
    const long = `/ipfs/${'a'.repeat(2043)}`
    const txt = answer([`dnslink=${long}`], [`dnslink=${V3}a`], ['dnslink='], ['dnslink=/ipfs/a b'], ['dnslink=/ipfs/\u202eab'], ['dnslink=noslash'], [`dnslink=${V3}`])
    expect(await dnslinkValues('app.example', txt, signal)).toEqual([V3])
  })

  it('is not found without a value and unavailable when DNS fails, in the old words', async () => {
    await expect(dnslinkValues('a.example', answer(['other'], ['dnslink=']), signal)).rejects.toMatchObject({ failure: 'not-found', message: 'a.example publishes no DNSLink' })
    await expect(dnslinkValues('a.example', async () => { throw new Error('SERVFAIL') }, signal)).rejects.toMatchObject({ failure: 'unavailable', message: 'DNSLink for a.example: SERVFAIL' })
  })
})

describe('ddocTxtOf', () => {
  const HASH_A = 'aa'.repeat(32)
  const HASH_B = 'bb'.repeat(32)
  const apex = (...records: string[][]) => async (): Promise<string[][]> => records

  it('asks the domain itself, not _dnslink', async () => {
    const asked: string[] = []
    await ddocTxtOf('app.example', async (name) => { asked.push(name); return [] }, signal)
    expect(asked).toEqual(['app.example'])
  })

  it('reads the DDOC= record among the others', async () => {
    expect(await ddocTxtOf('app.example', apex(['v=spf1 -all'], [`DDOC=0/${HASH_A}`], ['dnslink=/ipfs/a']), signal)).toEqual({ version: 0, bundleHash: `sha256:${HASH_A}` })
  })

  it('joins a record split into strings', async () => {
    expect(await ddocTxtOf('app.example', apex(['DDOC=4/', HASH_A.slice(0, 30), HASH_A.slice(30)]), signal)).toEqual({ version: 4, bundleHash: `sha256:${HASH_A}` })
  })

  it('keeps the highest version, and the first in sort order on a tie', async () => {
    expect(await ddocTxtOf('app.example', apex([`DDOC=0/${HASH_A}`], [`DDOC=3/${HASH_B}`], ['DDOC=x/zz']), signal)).toEqual({ version: 3, bundleHash: `sha256:${HASH_B}` })
    expect(await ddocTxtOf('app.example', apex([`DDOC=2/${HASH_B}`], [`DDOC=2/${HASH_A}`]), signal)).toEqual({ version: 2, bundleHash: `sha256:${HASH_A}` })
  })

  it('considers at most 8 records', async () => {
    const lower = Array.from({ length: 8 }, (_, i) => [`DDOC=1/${String(i).repeat(64)}`])
    expect(await ddocTxtOf('app.example', apex(...lower, [`DDOC=9/${HASH_A}`]), signal)).toMatchObject({ version: 1 })
  })

  it('gives undefined, never an error, for a failed lookup, an empty answer or no valid value', async () => {
    expect(await ddocTxtOf('app.example', async () => { throw new Error('SERVFAIL') }, signal)).toBeUndefined()
    expect(await ddocTxtOf('app.example', apex(), signal)).toBeUndefined()
    expect(await ddocTxtOf('app.example', apex(['DDOC=x/zz'], ['ddoc=0/' + HASH_A], [`DDOC=0/${HASH_A}${'a'.repeat(2048)}`]), signal)).toBeUndefined()
  })
})

describe('a value is read as its type reads a text record', () => {
  const answer = (...values: string[]) => async (): Promise<string[][]> => values.map((value) => [`dnslink=${value}`])
  const multihash = Digest.create(0x00, new Uint8Array([7]))
  const content = CID.createV1(0x55, multihash)
  const key = CID.createV1(0x72, multihash)

  it('reads one slash after the name, as a path names a site, as no part of the value, and nothing more', async () => {
    const values = [`/ipfs/${content.toString()}/`, `/ipns/${key.toString(base36)}/`, '/ipns/docs.example/']
    expect(await dnslinkValues('a.example', answer(...values, `/ipfs/${content.toString()}`), signal)).toEqual(values.map((value) => value.slice(0, -1)).sort())
    expect(await dnslinkValues('a.example', answer(`/ipfs/${content.toString()}//`, `/ipns/${key.toString(base36)}/x`, '/ipfs/', '/ipns/', V1), signal)).toEqual([V1])
  })

  it('is not read as a key under the namespace of content, nor content under the namespace of keys', async () => {
    const wrong = [`/ipfs/${key.toString(base36)}`, `/ipfs/${key.toString()}`, `/ipns/${CID.createV1(0x70, multihash).toString()}`, `/ipns/${CID.createV1(0x70, multihash).toString(base36)}`]
    expect(await dnslinkValues('a.example', answer(...wrong, V1), signal)).toEqual([V1])
  })

  it('spells a DNS name as it is, whatever its case, and refuses a name that is not one', async () => {
    expect(await dnslinkValues('a.example', answer('/ipns/Docs.Example.COM', '/ipns/localhost', '/ipns/a_b.example'), signal)).toEqual(['/ipns/Docs.Example.COM'])
  })
})

describe('dnslinkRecords', () => {
  const A = `/ipfs/${CID.createV1(0x55, Digest.create(0x00, new Uint8Array([20]))).toString()}`
  const B = `/ipfs/${CID.createV1(0x55, Digest.create(0x00, new Uint8Array([21]))).toString()}`
  const ARW = `/arw/${'a'.repeat(43)}`
  const MAGNET = `/magnet/urn:btih:${'0a'.repeat(20)}`
  const HASH = 'cd'.repeat(32)
  const dns = (answers: Record<string, string[][] | Error>): ResolveTxt => async (name) => {
    const answer = answers[name] ?? []
    if (answer instanceof Error) throw answer
    return answer
  }
  const record = (value: string, type: string): unknown => ({ type, key: 'dnslink', pointer: dnslinkName('docs.example', value), provenance: { via: 'address' } })

  it('gives the first value of the type that names DNS names the Site Owner Default, and every other value a record of its own type', async () => {
    const [first, second] = [A, B].sort() as [string, string]
    const txt = dns({ '_dnslink.docs.example': [[`dnslink=${ARW}`], [`dnslink=${second}`], [`dnslink=${MAGNET}`], [`dnslink=${first}`], ['dnslink=/ipns/z.example']] })
    expect(await dnslinkRecords('docs.example', txt, signal)).toEqual([record(ARW, 'arw'), record(first, 'contenthash'), record(second, 'ipfs'), record('/ipns/z.example', 'ipfs'), record(MAGNET, 'magnet')])
  })

  it('is not found when no value is usable, also when the domain has a DDOC record, and unavailable when DNS fails', async () => {
    const none = dns({ '_dnslink.docs.example': [['dnslink=/bzz/abc'], ['dnslink=/arw/short'], ['dnslink=garbage']], 'docs.example': [[`DDOC=0/${HASH}`]] })
    await expect(dnslinkRecords('docs.example', none, signal)).rejects.toMatchObject({ failure: 'not-found', message: 'docs.example publishes no DNSLink' })
    await expect(dnslinkRecords('docs.example', dns({ '_dnslink.docs.example': new Error('SERVFAIL') }), signal)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('follows the values with the DDOC record the domain itself holds', async () => {
    const txt = dns({ '_dnslink.docs.example': [[`dnslink=${A}`]], 'docs.example': [['v=spf1'], [`DDOC=0/${HASH}`]] })
    expect(await dnslinkRecords('docs.example', txt, signal)).toEqual([record(A, 'contenthash'), { type: 'ddoc', key: 'ddoc-txt', pointer: { kind: 'ddoc-root', bundleHash: `sha256:${HASH}` }, provenance: { via: 'dns', domain: 'docs.example' } }])
  })
})

describe('a DNSLink value that ends in a slash', () => {
  it('names an address a record can be loaded from', async () => {
    const cid = CID.createV1(0x55, Digest.create(0x00, new Uint8Array([9]))).toString()
    const records = await dnslinkRecords('docs.example', async (name) => name === '_dnslink.docs.example' ? [[`dnslink=/ipfs/${cid}/`]] : [], new AbortController().signal)
    expect(records.map((entry) => recordAddressOf(entry)?.written)).toEqual([cid])
  })
})
