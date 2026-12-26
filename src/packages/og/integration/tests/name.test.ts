import { describe, expect, it } from 'vitest'
import { toEventSelector } from 'viem'
import { namehash } from 'viem/ens'
import { MAX_LABEL_BYTES, MAX_SUB_LABEL_BYTES, keyOf, nodeOf, ogNameFromHost } from '../name.js'
import { TOPICS } from '../pins.js'

const refused = expect.objectContaining({ failure: 'invalid-name' })

const ogLabelFromHost = (host: string): string => ogNameFromHost(host).path

describe('ogNameFromHost, a name of the registry', () => {
  it('reads the label of a name under .og, with or without a trailing dot', () => {
    expect(ogLabelFromHost('alice.og')).toBe('alice')
    expect(ogLabelFromHost('a.og')).toBe('a')
    expect(ogLabelFromHost('a-b-9.og')).toBe('a-b-9')
    expect(ogLabelFromHost('alice.og.')).toBe('alice')
  })

  it('refuses a host that is not under .og', () => {
    for (const host of ['alice.eth', 'alice', 'alice.og.eth', '', 'og', '.og', 'alice.ogg']) expect(() => ogLabelFromHost(host), host).toThrow(refused)
  })

  it('refuses a label that is not in ENSIP-15 form, so one name has one spelling', () => {
    for (const host of ['Alice.og', 'al ice.og', 'al_ice.og', 'ａlice.og', `a${String.fromCodePoint(0x200d)}b.og`]) expect(() => ogLabelFromHost(host), host).toThrow(refused)
  })

  it('refuses an empty label', () => {
    for (const host of ['..og', 'alice..og', '.alice.og']) expect(() => ogLabelFromHost(host), host).toThrow(refused)
  })

  it('refuses an internationalised host in punycode, which the address bar sends for any non-ASCII name', () => {
    expect(() => ogLabelFromHost('xn--vitlik-6qa.og')).toThrow(refused)
  })

  it('refuses a label over 32 bytes and takes one of exactly 32', () => {
    expect(ogLabelFromHost(`${'a'.repeat(MAX_LABEL_BYTES)}.og`)).toBe('a'.repeat(MAX_LABEL_BYTES))
    expect(() => ogLabelFromHost(`${'a'.repeat(MAX_LABEL_BYTES + 1)}.og`)).toThrow(refused)
  })

  it('refuses a host that is not ASCII', () => {
    expect(() => ogLabelFromHost('é.og')).toThrow(refused)
  })
})

describe('keyOf', () => {
  it("is the label's UTF-8 bytes, padded with zeros to 32", () => {
    expect(keyOf('ecdn')).toBe(`0x6563646e${'00'.repeat(28)}`)
    expect(keyOf('é')).toBe(`0xc3a9${'00'.repeat(30)}`)
    expect(keyOf('a'.repeat(32))).toBe(`0x${'61'.repeat(32)}`)
  })

  it('is what the registry files the live names under', () => {
    expect(keyOf('chaosroadsmint')).toBe('0x6368616f73726f6164736d696e74000000000000000000000000000000000000')
    expect(keyOf('mason')).toBe(`0x6d61736f6e${'00'.repeat(27)}`)
  })
})

describe('ogNameFromHost, a sub-name', () => {
  it('returns the root label, the labels before it and the full name', () => {
    expect(ogNameFromHost('me.jblay.og')).toEqual({ root: 'jblay', subs: ['me'], name: 'me.jblay.og', path: 'me.jblay' })
    expect(ogNameFromHost('a.b.c.d.e.f.g.h.og').subs).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect(ogNameFromHost('www.alice.og.').path).toBe('www.alice')
  })

  it('refuses a ninth label, a label of another shape, punycode and labels over their length', () => {
    const long = (length: number): string => 'a'.repeat(length)
    for (const host of ['a.b.c.d.e.f.g.h.i.og', '-a.b.og', 'a-.b.og', 'a_b.c.og', 'a.B.og', 'xn--e1a.b.og', 'a.xn--e1a.og', `${long(MAX_SUB_LABEL_BYTES + 1)}.b.og`, `b.${long(MAX_LABEL_BYTES + 1)}.og`]) {
      expect(() => ogNameFromHost(host), host).toThrow(refused)
    }
    expect(ogNameFromHost(`${long(MAX_SUB_LABEL_BYTES)}.${long(MAX_LABEL_BYTES)}.og`).subs).toHaveLength(1)
  })

  it('refuses a name over 255 bytes in all, and takes one of 255', () => {
    const labels = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(55), 'e'.repeat(3)]
    const name = `${labels.join('.')}.og`
    expect(name).toHaveLength(255)
    expect(ogNameFromHost(name).subs).toHaveLength(4)
    expect(() => ogNameFromHost(`f${name}`)).toThrow(refused)
  })
})

describe('the node of a name in the OG.LIMO wrapper', () => {
  it('is the ENS namehash of the full name, as the logs of the live names carry it', () => {
    expect(nodeOf('jblay')).toBe('0x475edfd9f78859d14743affa57ebbd4f95f39e667ef3e1befe97b551df240704')
    expect(nodeOf('me.jblay')).toBe('0x64df796767f3672a627ca82eab73dac688977bbc43670a94594196296e936311')
    expect(nodeOf('endless.unblocked')).toBe(namehash('endless.unblocked.og'))
  })
})

describe('the topics of the OG.LIMO contracts and the child registrar', () => {
  it('are the selectors of their events', () => {
    expect(TOPICS.ownershipGeneration).toBe(toEventSelector('event OwnershipGeneration(bytes32 indexed node, uint256 generation)'))
    expect(TOPICS.legacyContentChanged).toBe(toEventSelector('event LegacyContentChanged(bytes32 indexed node, bytes32 content)'))
    expect(TOPICS.textChanged).toBe(toEventSelector('event TextChanged(bytes32 indexed node, string key, string value)'))
    expect(TOPICS.recordChanged).toBe(toEventSelector('event RecordChanged(bytes32 indexed label, address destination, bytes32 contentHash)'))
  })
})
