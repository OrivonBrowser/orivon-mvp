// The DNS message writer and reader: answers recorded from a real resolver, compressed names built by hand, and
// hostile input. The reader either answers or throws its own error, never anything else.

import { describe, expect, it } from 'vitest'
import { buildQuery, DnsMessageError, parseAnswer } from '../message.js'
import type { DnsQuestion } from '../message.js'
import { reply, u16, wire } from './dns-server.test-helpers.js'
import type { FixtureRecord } from './dns-server.test-helpers.js'

/** Recorded with the id 0x1234 from the resolver of a real machine; base64 of the whole message. */
const RECORDED: ReadonlyArray<readonly [string, number, string]> = [
  ['github.com', 15, 'EjSBgAABAAAAAAABBmdpdGh1YgNjb20AAA8AAQAAKSAAAAAAAAAA'],
  ['github.com', 16, 'EjSBgAABAAAAAAABBmdpdGh1YgNjb20AABAAAQAAKSAAAAAAAAAA'],
  ['github.com', 2, 'EjSBgAABAAAAAAABBmdpdGh1YgNjb20AAAIAAQAAKSAAAAAAAAAA'],
  ['github.com', 6, 'EjSBgAABAAAAAAABBmdpdGh1YgNjb20AAAYAAQAAKSAAAAAAAAAA'],
  ['github.com', 257, 'EjSBgAABAAAAAAABBmdpdGh1YgNjb20AAQEAAQAAKSAAAAAAAAAA'],
  ['registry.npmjs.org', 28, 'EjSBgAABAAAAAAABCHJlZ2lzdHJ5BW5wbWpzA29yZwAAHAABAAApIAAAAAAAAAA='],
  ['registry.npmjs.org', 65, 'EjSBgAABAAAAAAABCHJlZ2lzdHJ5BW5wbWpzA29yZwAAQQABAAApIAAAAAAAAAA='],
  ['www.github.com', 1, 'EjSBgAABAAIAAAABA3d3dwZnaXRodWIDY29tAAABAAHADAAFAAEAAAAeAALAEMAQAAEAAQAAAB4ABIxScQQAACkgAAAAAAAAAA=='],
  ['npmjs.org', 2, 'EjSBgAABAAAAAAABBW5wbWpzA29yZwAAAgABAAApIAAAAAAAAAA='],
  ['githubusercontent.com', 6, 'EjSBgwABAAAAAAABEWdpdGh1YnVzZXJjb250ZW50A2NvbQAABgABAAApIAAAAAAAAAA='],
  ['_github._tcp.github.com', 33, 'EjSBgwABAAAAAAABB19naXRodWIEX3RjcAZnaXRodWIDY29tAAAhAAEAACkgAAAAAAAAAA==']
]

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(Buffer.from(base64, 'base64'))
const asked = (name: string, type: number): DnsQuestion => ({ id: 0x1234, name, type })
const MX = asked('mail.example.net', 15)

/** A reply to `question` holding these records, written by the fixture server's writer. */
const answerTo = (question: DnsQuestion, records: readonly FixtureRecord[] = [], rcode = 0): Uint8Array =>
  reply(buildQuery(question), { rcode, records })

/** A pointer at the question's name. */
const POINTER = [0xc0, 12]
/** Where `example.net` starts inside the question `mail.example.net`: after the 12-byte header and `4mail`. */
const ZONE = [0xc0, 17]

describe('buildQuery', () => {
  it('writes one question, recursion desired, an OPT record of 1232 bytes and no option', () => {
    expect(Array.from(buildQuery(MX))).toEqual([
      0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 1, ...wire('mail.example.net'), 0, 15, 0, 1,
      0, 0, 41, 0x04, 0xd0, 0, 0, 0, 0, 0, 0
    ])
  })
})

describe('parseAnswer', () => {
  it.each(RECORDED)('reads the recorded answer for %s type %i', (name, type, base64) => {
    const answer = parseAnswer(bytesOf(base64), asked(name, type))
    for (const record of answer.records) expect(record.name.endsWith('.')).toBe(false)
  })

  it('reads a recorded answer with an alias and compressed names', () => {
    const [name, type, base64] = RECORDED.find((entry) => entry[0] === 'www.github.com') as (typeof RECORDED)[number]
    const { records } = parseAnswer(bytesOf(base64), asked(name, type))
    expect(records.map((record) => [record.name, record.type])).toEqual([['www.github.com', 5], ['github.com', 1]])
    expect(Array.from(records[0]?.data ?? [])).toEqual(wire('github.com'))
    expect(records[1]?.data).toHaveLength(4)
  })

  it('writes compressed names in data in full, for MX, SRV, SOA, NS, CNAME and PTR', () => {
    const records = [
      { type: 15, data: [...u16(10), 2, 0x6d, 0x78, ...ZONE] },
      { type: 33, data: [...u16(1), ...u16(2), ...u16(5222), ...POINTER] },
      { type: 6, data: [...POINTER, ...ZONE, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0, 5] },
      { type: 2, data: ZONE },
      { type: 5, data: POINTER },
      { type: 12, data: ZONE }
    ]
    const data = parseAnswer(answerTo(MX, records), MX).records.map((record) => Array.from(record.data))
    expect(data).toEqual([
      [0, 10, ...wire('mx.example.net')],
      [0, 1, 0, 2, 0x14, 0x66, ...wire('mail.example.net')],
      [...wire('mail.example.net'), ...wire('example.net'), 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0, 5],
      wire('example.net'), wire('mail.example.net'), wire('example.net')
    ])
  })

  it('keeps the bytes of every other type, as a copy', () => {
    const text = [3, 0xc0, 0x0c, 0x41]
    const message = answerTo(MX, [{ type: 16, data: text }])
    const [record] = parseAnswer(message, MX).records
    message.fill(0)
    expect(Array.from(record?.data ?? [])).toEqual(text)
  })

  it('writes owner names as DNS text, lower case', () => {
    const [record] = parseAnswer(answerTo(MX, [{ type: 16, data: [0], name: 'A b.C\\d.E\u0001f' }]), MX).records
    expect(record?.name).toBe('a\\032b.c\\\\d.e\\001f')
  })

  it('takes a TTL with the top bit set as zero', () => {
    expect(parseAnswer(answerTo(MX, [{ type: 16, data: [0], ttl: 0x80000001 }]), MX).records[0]?.ttl).toBe(0)
  })

  it('reports the response code and the truncated bit without reading records', () => {
    expect(parseAnswer(answerTo(MX, [], 3), MX)).toEqual({ rcode: 3, truncated: false, records: [] })
    expect(parseAnswer(reply(buildQuery(MX), {}, true), MX).truncated).toBe(true)
  })

  const forged: ReadonlyArray<readonly [string, () => Uint8Array]> = [
    ['another id', () => { const m = answerTo(MX, []); m[0] = 0; return m }],
    ['a query, not a response', () => buildQuery(MX)],
    ['another name', () => answerTo(asked('other.example.net', 15), [])],
    ['another type', () => answerTo(asked('mail.example.net', 16), [])],
    ['another class in the question', () => { const m = answerTo(MX, []); m[m.length - 1] = 3; return m }],
    ['two questions', () => { const m = answerTo(MX, []); m[5] = 2; return m }],
    ['more records counted than sent', () => { const m = answerTo(MX, []); m[7] = 5; return m }],
    ['an absurd count', () => { const m = answerTo(MX, []); m[6] = 0xff; return m }],
    ['a record of another class', () => { const m = answerTo(MX, [{ type: 16, data: [0] }]); m[m.length - 8] = 3; return m }],
    ['a pointer to itself', () => { const m = [...answerTo(MX, [])]; m[7] = 1; m.push(0xc0, m.length, 0, 16, 0, 1, 0, 0, 0, 0, 0, 0); return Uint8Array.from(m) }],
    ['a pointer past the end', () => answerTo(MX, [{ type: 5, data: [0xc0, 200] }])],
    // Byte 48 is the second record's owner name: a good name, which only the backwards rule keeps the first from using.
    ['a pointer forwards to a good name', () => answerTo(MX, [{ type: 5, data: [0xc0, 48] }, { type: 16, data: [0], name: 'x.net' }])],
    ['two pointers in a circle', () => {
      const start = answerTo(MX, []).length + 12
      return answerTo(MX, [{ type: 5, data: [1, 0x61, 0xc0, start] }])
    }],
    ['a name running past its record data', () => answerTo(MX, [{ type: 5, data: [5, 0x61] }])],
    ['bytes left over in MX data', () => answerTo(MX, [{ type: 15, data: [0, 1, 0, 9] }])],
    ['a name over 255 bytes', () => answerTo(MX, [{ type: 2, data: [...Array.from({ length: 5 }, () => [63, ...Array.from({ length: 63 }, () => 0x61)]).flat(), 0] }])],
    ['an unknown label kind', () => answerTo(MX, [{ type: 2, data: [0x80, 0] }])]
  ]

  it.each(forged)('refuses %s', (_what, message) => {
    expect(() => parseAnswer(message(), MX)).toThrow(DnsMessageError)
  })

  /** Every message the fuzzing starts from, with the question it answers. */
  const seeds: ReadonlyArray<readonly [Uint8Array, DnsQuestion]> = [
    ...RECORDED.map(([name, type, base64]) => [bytesOf(base64), asked(name, type)] as const),
    [answerTo(MX, [{ type: 15, data: [0, 10, ...ZONE] }, { type: 6, data: [...POINTER, ...ZONE, ...Array.from({ length: 20 }, () => 1)] }]), MX]
  ]

  const onlyItsOwnError = (message: Uint8Array, question: DnsQuestion): void => {
    try {
      parseAnswer(message, question)
    } catch (error) {
      expect(error).toBeInstanceOf(DnsMessageError)
    }
  }

  it('answers or throws its own error for every truncation of every message', () => {
    for (const [message, question] of seeds) {
      for (let length = 0; length < message.length; length += 1) onlyItsOwnError(message.subarray(0, length), question)
    }
  })

  it('answers or throws its own error for seeded random changes', () => {
    let state = 0x2545f491
    const random = (below: number): number => {
      state ^= state << 13
      state ^= state >>> 17
      state ^= state << 5
      return (state >>> 0) % below
    }
    for (const [message, question] of seeds) {
      for (let round = 0; round < 3_000; round += 1) {
        const changed = Uint8Array.from(message)
        for (let i = 1 + random(6); i > 0; i -= 1) {
          // Changes after the header and question reach the record reader, where the pointers and lengths are.
          changed[12 + random(changed.length - 12)] = random(3) === 0 ? 0xc0 : random(256)
        }
        if (random(2) === 0) changed[7] = random(8)
        onlyItsOwnError(changed, question)
      }
    }
  })
})
