import { describe, expect, it } from 'vitest'
import { MAX_DNS_LABEL_BYTES, MAX_DNS_NAME_BYTES, readDnsName } from '../dns-name.js'

const text = (value: string): number[] => Array.from(new TextEncoder().encode(value))
const label = (value: string): number[] => [text(value).length, ...text(value)]
/** A name in the wire format ENS uses: each label after its length, then a zero byte. */
const wire = (...labels: string[]): Uint8Array => Uint8Array.from([...labels.flatMap(label), 0])

describe('readDnsName', () => {
  it('reads the labels of a name as a dotted name', () => {
    expect(readDnsName(wire('alice', 'v1', 'orivonid', 'eth'))).toBe('alice.v1.orivonid.eth')
    expect(readDnsName(wire('eth'))).toBe('eth')
  })

  it('reads the name ENS spells for vitalik.eth from its published encoding', () => {
    expect(readDnsName(Uint8Array.from(Buffer.from('07766974616c696b03657468' + '00', 'hex')))).toBe('vitalik.eth')
  })

  it('reads a name with no label as the empty name, which is the root', () => {
    expect(readDnsName(Uint8Array.of(0))).toBe('')
  })

  it('reads a label of text beyond ASCII', () => {
    const accented = [...text('caf'), 0xc3, 0xa9]
    expect(readDnsName(Uint8Array.from([accented.length, ...accented, ...label('eth'), 0]))).toBe('café.eth')
  })

  it('leaves the characters no one should read for the caller to spell out', () => {
    expect(readDnsName(wire('a‮b', 'eth'))).toBe('a‮b.eth')
  })

  it('takes a label of 63 bytes and refuses one of 64', () => {
    expect(MAX_DNS_LABEL_BYTES).toBe(63)
    expect(readDnsName(wire('a'.repeat(63), 'eth'))).toBe(`${'a'.repeat(63)}.eth`)
    expect(readDnsName(Uint8Array.from([64, ...text('a'.repeat(64)), 0]))).toBeUndefined()
  })

  it('takes a name of 255 bytes in all and refuses one of 256', () => {
    expect(MAX_DNS_NAME_BYTES).toBe(255)
    const full = wire('a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61))
    expect(full.length).toBe(255)
    expect(readDnsName(full)).toBe(`${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`)
    const over = wire('a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(62))
    expect(over.length).toBe(256)
    expect(readDnsName(over)).toBeUndefined()
  })

  it.each([
    ['no bytes', Uint8Array.of()],
    ['no ending zero', Uint8Array.from([...label('alice'), ...label('eth')])],
    ['a label cut short', Uint8Array.from([5, ...text('ali')])],
    ['a label that runs into the end with nothing after it', Uint8Array.from([5, ...text('alice')])],
    ['a byte after the ending zero', Uint8Array.from([...wire('alice', 'eth'), 0])],
    ['a label after the ending zero', Uint8Array.from([...wire('alice'), ...label('eth'), 0])],
    ['a compression pointer', Uint8Array.from([...label('alice'), 0xc0, 0x0c])],
    ['a length with the extended-label bits', Uint8Array.from([0x41, ...text('a'.repeat(65)), 0])]
  ])('refuses %s', (_what, data) => {
    expect(readDnsName(data)).toBeUndefined()
  })

  it('refuses a label that holds a dot, which the dotted name could not tell from two labels', () => {
    expect(readDnsName(wire('a.b', 'eth'))).toBeUndefined()
  })

  it('refuses a label that is not UTF-8 text', () => {
    expect(readDnsName(Uint8Array.from([2, 0xc3, 0x28, ...label('eth'), 0]))).toBeUndefined()
    expect(readDnsName(Uint8Array.from([1, 0xff, ...label('eth'), 0]))).toBeUndefined()
  })
})
