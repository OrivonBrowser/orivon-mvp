import { describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import * as Digest from 'multiformats/hashes/digest'
import { dnslinkRecords, dnslinkValues, resolveDnslink } from '../dnslink.js'

// The record types of this file: the one that names DNS names is a fixture with namespaces of its own, in place of the one the product has, and the others are as they are.
// Nothing in `dnslink.ts` names a namespace, so a DNSLink value is read by these.
// The fixture borrows `bzz`, a word of the closed `RecordType` union, because `dnslinkRecords` keeps only the types that union names.
vi.mock('../../../standards/record-types/index.js', async () => {
  const actual = await vi.importActual<typeof import('../../../standards/record-types/index.js')>('../../../standards/record-types/index.js')
  const base = actual.RECORD_TYPES.find((definition) => definition.recordType === 'ipfs')
  if (base === undefined) throw new Error('the base type is not in the list')
  const fixture = {
    ...base,
    recordType: 'bzz',
    name: 'Fixture',
    textKey: 'content.fixture',
    contenthash: [],
    text: [
      { protocol: 'fixcontent', prefixes: ['fixcontent://', '/fixcontent/'], reads: 'content', bare: true, asDefault: true },
      { protocol: 'fixname', prefixes: ['fixname://', '/fixname/'], reads: 'key-or-dns', asDefault: true }
    ],
    dnslink: [{ namespace: '/fixcontent/' }, { namespace: '/fixname/' }]
  }
  return { ...actual, RECORD_TYPES: [fixture, ...actual.RECORD_TYPES.filter((definition) => definition.recordType !== 'ipfs' && definition.recordType !== 'bzz')] }
})

const signal = new AbortController().signal
const cidAt = (i: number): string => CID.createV1(0x55, Digest.create(0x00, new Uint8Array([i]))).toString()
const answer = (...values: string[]) => async (): Promise<string[][]> => values.map((value) => [`dnslink=${value}`])

describe('DNSLink over the namespaces the record types declare', () => {
  it('counts a value of a fixture namespace, by how its type reads a text record', async () => {
    const own = [`/fixcontent/${cidAt(1)}`, `/fixcontent/${cidAt(2)}/`, '/fixname/docs.example']
    expect(await dnslinkValues('a.example', answer(...own, `/fixcontent/${cidAt(3)}/sub`, '/fixcontent/notacid', '/fixname/localhost', '/fixname/'), signal)).toEqual(own.map((value) => value.replace(/\/$/, '')).sort())
  })

  it('counts no value of a namespace no type declares, whatever it holds', async () => {
    await expect(dnslinkValues('a.example', answer(`/ipfs/${cidAt(1)}`, '/ipns/docs.example'), signal)).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('leaves a namespace the data checks itself to the data, and keeps the others counted', async () => {
    const arw = `/arw/${'a'.repeat(43)}`
    expect(await dnslinkValues('a.example', answer(arw, '/arw/short', `/fixcontent/${cidAt(1)}`), signal)).toEqual([arw, `/fixcontent/${cidAt(1)}`].sort())
  })

  it('follows the first value of the type that names DNS names, past values of the types that do not', async () => {
    const arw = `/arw/${'a'.repeat(43)}`
    const value = `/fixcontent/${cidAt(1)}`
    expect(await resolveDnslink('a.example', answer(arw, value), signal)).toBe(value)
    await expect(resolveDnslink('a.example', answer(arw), signal)).rejects.toMatchObject({ failure: 'not-found' })
  })
})

describe('DNSLink records over the type the data says names DNS names', () => {
  it('gives the first value the Site Owner Default and every record the type that names DNS names, whatever its word', async () => {
    const [first, second, third] = [`/fixcontent/${cidAt(1)}`, `/fixcontent/${cidAt(2)}`, '/fixname/docs.example']
    const records = await dnslinkRecords('a.example', answer(third, second, first), signal)
    expect(records.map((record) => [record.type, record.pointer])).toEqual([
      ['contenthash', { kind: 'dnslink', type: 'bzz', domain: 'a.example', target: first }],
      ['bzz', { kind: 'dnslink', type: 'bzz', domain: 'a.example', target: second }],
      ['bzz', { kind: 'dnslink', type: 'bzz', domain: 'a.example', target: third }]
    ])
  })
})
