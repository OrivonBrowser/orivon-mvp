import { describe, expect, it } from 'vitest'
import { MAX_PARAM_ROWS as PINNED_PARAM_ROWS } from '../../../../../../test/support/recorded-coin-pins.js'
import { MAX_EXPLAINED_PARAMS } from '../../../../../main/shell/confirm-sheet/confirm-spec.js'
import type { AbiValue } from '../../../../coin-lib/eth/abi-read.js'
import { drawCall, drawValue, hidesArguments, MAX_NAME_SHOWN, MAX_PARAM_ROWS, MAX_STRING_SHOWN } from '../explained-draw.js'
import type { ExplainedCall, ExplainedValue } from '../explained-call.js'

const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const text = (value: string): AbiValue => ({ kind: 'string', value })
const address = (value: string): AbiValue => ({ kind: 'address', value })

describe('drawValue', () => {
  it('draws an address short, and marks the account that signs', () => {
    expect(drawValue(address(OTHER), OWNER)).toBe('0x7099...79C8')
    expect(drawValue(address(OWNER), OWNER)).toBe('0xf39F...2266 (you)')
    expect(drawValue(address(OWNER), OWNER.toLowerCase())).toBe('0xf39F...2266 (you)')
    expect(drawValue(address(OWNER), undefined)).toBe('0xf39F...2266')
  })

  it('draws a number in decimal, whole, whatever its size', () => {
    expect(drawValue({ kind: 'uint', value: 1_000_000n }, undefined)).toBe('1000000')
    expect(drawValue({ kind: 'int', value: -42n }, undefined)).toBe('-42')
    const biggest = (1n << 256n) - 1n
    expect(drawValue({ kind: 'uint', value: biggest }, undefined)).toBe(biggest.toString())
  })

  it('draws a boolean as a word', () => {
    expect(drawValue({ kind: 'bool', value: true }, undefined)).toBe('true')
    expect(drawValue({ kind: 'bool', value: false }, undefined)).toBe('false')
  })

  it('draws a fixed byte string short unless it is already short', () => {
    expect(drawValue({ kind: 'fixed-bytes', value: `0x8c1f${'00'.repeat(28)}02de` }, undefined)).toBe('0x8c1f...02de')
    expect(drawValue({ kind: 'fixed-bytes', value: '0x095ea7b3' }, undefined)).toBe('0x095ea7b3')
    expect(drawValue({ kind: 'fixed-bytes', value: '0xab' }, undefined)).toBe('0xab')
  })

  it('draws bytes and arrays by how much they hold', () => {
    expect(drawValue({ kind: 'bytes', value: new Uint8Array(164) }, undefined)).toBe('164 bytes')
    expect(drawValue({ kind: 'bytes', value: new Uint8Array(1) }, undefined)).toBe('1 byte')
    expect(drawValue({ kind: 'array', items: [text('a'), text('b'), text('c')] }, undefined)).toBe('3 items')
    expect(drawValue({ kind: 'array', items: [text('a')] }, undefined)).toBe('1 item')
    expect(drawValue({ kind: 'array', items: [] }, undefined)).toBe('0 items')
    expect(drawValue({ kind: 'tuple', items: [text('a'), text('b')] }, undefined)).toBe('2 fields')
  })

  it('draws a string as the site text it is: hidden characters spelled out, clipped at forty', () => {
    expect(drawValue(text('qaregister'), undefined)).toBe('qaregister')
    expect(drawValue(text('line\nbreak'), undefined)).not.toContain('\n')
    expect(drawValue(text('a‮b'), undefined)).toBe('a\\u{202e}b')
    const long = 'x'.repeat(MAX_STRING_SHOWN + 20)
    const drawn = drawValue(text(long), undefined)
    expect(drawn).toBe(`${'x'.repeat(MAX_STRING_SHOWN)}...`)
  })

  it('says so for an empty string', () => {
    expect(drawValue(text(''), undefined)).toBe('(empty)')
  })
})

describe('drawValue, a name', () => {
  const name = (value: string): ExplainedValue => ({ kind: 'dns-name', value })

  it('draws a name whole', () => {
    expect(drawValue(name('alice.v1.orivonid.eth'), undefined)).toBe('alice.v1.orivonid.eth')
  })

  it('draws it as the site text it is: hidden characters spelled out', () => {
    expect(drawValue(name('a\u202eb.eth'), undefined)).toBe('a\\u{202e}b.eth')
    expect(drawValue(name('line\nbreak.eth'), undefined)).not.toContain('\n')
  })

  it('says so for the root', () => {
    expect(drawValue(name(''), undefined)).toBe('(root)')
  })

  it('keeps the end of a name too long to draw, because the end is what names who runs it', () => {
    const long = `${'x'.repeat(30)}.${'y'.repeat(30)}.${'z'.repeat(30)}.example.eth`
    const drawn = drawValue(name(long), undefined)
    expect(drawn).toBe(`...${'z'.repeat(30)}.example.eth`)
    expect([...drawn].length).toBeLessThanOrEqual(MAX_NAME_SHOWN + 3)
    expect(long.endsWith(drawn.slice(3))).toBe(true)
  })

  it('draws a name that just fits whole, and cuts at a label one that does not', () => {
    const fits = `${'x'.repeat(MAX_NAME_SHOWN - 4)}.eth`
    expect(drawValue(name(fits), undefined)).toBe(fits)
    expect(drawValue(name(`a${fits}`), undefined)).toBe('...eth')
  })

  it('cuts the end of a last label that is long by itself', () => {
    const drawn = drawValue(name(`${'q'.repeat(MAX_NAME_SHOWN + 10)}`), undefined)
    expect(drawn).toBe(`${'q'.repeat(MAX_NAME_SHOWN)}...`)
  })
})

function explained (over: Partial<ExplainedCall> = {}): ExplainedCall {
  return {
    selector: '0x787c7cf2',
    signature: 'register(string,address,address,bytes32)',
    name: 'register',
    rows: [
      { name: 'label', type: 'string', value: text('qaregister') },
      { name: 'owner', type: 'address', value: address(OWNER) },
      { name: 'resolver', type: 'address', value: address(OTHER) },
      { name: 'secret', type: 'bytes32', value: { kind: 'fixed-bytes', value: `0x8c1f${'00'.repeat(28)}02de` } }
    ],
    does: [
      { kind: 'text', text: 'Buy ' }, { kind: 'value', param: 'label', value: text('qaregister') }, { kind: 'text', text: '.v1.orivonid.eth for good for ' },
      { kind: 'value', param: 'owner', value: address(OWNER) }
    ],
    note: 'Takes DAI from the allowance you gave.',
    movesValue: true,
    grantsPower: false,
    ...over
  }
}

describe('drawCall', () => {
  it('writes the function with the provider\'s names for its parameters, a drawn value for each, and the sentence in pieces', () => {
    const drawn = drawCall(explained(), OWNER)
    expect(drawn.signature).toBe('register(label, owner, resolver, secret)')
    expect(drawn.params).toEqual([
      { name: 'label', value: 'qaregister' }, { name: 'owner', value: `${OWNER} (you)` },
      { name: 'resolver', value: OTHER }, { name: 'secret', value: `0x8c1f${'00'.repeat(28)}02de` }
    ])
    expect(drawn.more).toBe(0)
    expect(drawn.sentence).toEqual([{ text: 'Buy ' }, { value: 'qaregister' }, { text: '.v1.orivonid.eth for good for ' }, { value: '0xf39F...2266 (you)' }])
    expect(drawn).toMatchObject({ movesValue: true, grantsPower: false, note: 'Takes DAI from the allowance you gave.' })
  })

  it('draws a function with no parameters', () => {
    const drawn = drawCall(explained({ name: 'claim', rows: [], does: [{ kind: 'text', text: 'Claim your reward' }] }), OWNER)
    expect(drawn.signature).toBe('claim()')
    expect(drawn.params).toEqual([])
  })

  it('shows at most twelve parameters and counts the rest', () => {
    const rows = Array.from({ length: 16 }, (_, at) => ({ name: `p${at.toString()}`, type: 'uint256', value: { kind: 'uint', value: BigInt(at) } as AbiValue }))
    const drawn = drawCall(explained({ rows, does: [{ kind: 'text', text: 'Do it' }] }), OWNER)
    expect(MAX_PARAM_ROWS).toBe(12)
    expect(drawn.params).toHaveLength(12)
    expect(drawn.params[11]).toEqual({ name: 'p11', value: '11' })
    expect(drawn.more).toBe(4)
    expect(drawn.signature).toBe(`register(${rows.map((row) => row.name).join(', ')})`)
  })

  it('lists a short list of values one by one, whole, and says when anything is left out', () => {
    const list = (length: number) => explained({ rows: [{ name: 'to', type: 'address[]', value: { kind: 'array', items: Array.from({ length }, () => address(OTHER)) } }], does: [] })
    expect(drawCall(list(2), OWNER).params).toEqual([{ name: 'to[0]', value: OTHER }, { name: 'to[1]', value: OTHER }])
    expect(hidesArguments(list(2), OWNER)).toBe(false)
    expect(drawCall(list(20), OWNER).params).toEqual([{ name: 'to', value: '20 items' }])
    expect(hidesArguments(list(20), OWNER)).toBe(true)
  })

  it('leaves the note out when the provider gave none', () => {
    const { note: _note, ...bare } = explained()
    expect('note' in drawCall(bare, OWNER)).toBe(false)
  })
})

describe('the number of parameters', () => {
  it('is what the confirmation sheet lists, and what the tests of core write down', () => {
    expect([MAX_EXPLAINED_PARAMS, PINNED_PARAM_ROWS]).toEqual([MAX_PARAM_ROWS, MAX_PARAM_ROWS])
  })
})
