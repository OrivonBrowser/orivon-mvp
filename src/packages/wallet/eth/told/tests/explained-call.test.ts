import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import { MAX_CALLDATA_BYTES } from '../../../../../wallet/eth/abi-read.js'
import { checkFunction, explainCall } from '../explained-call.js'
import type { ExplainableFunction } from '../explained-call.js'

const REGISTER = 'register(string,address,address,bytes32)'
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const RESOLVER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const SECRET = `0x8c1f${'00'.repeat(28)}d2de`

/** `encodeFunctionData` of viem for the registrar's `register("qaregister", OWNER, RESOLVER, SECRET)`, copied here so the vector does not move with the encoder. */
const REGISTER_CALL = '0x787c7cf20000000000000000000000000000000000000000000000000000000000000080000000000000000000000000f39fd6e51aad88f6f4ce6ab8827279cfffb9226600000000000000000000000070997970c51812dc3a010c7d01b50e0d17dc79c88c1f00000000000000000000000000000000000000000000000000000000d2de000000000000000000000000000000000000000000000000000000000000000a7161726567697374657200000000000000000000000000000000000000000000'

const bytes = (data: string): Uint8Array => Uint8Array.from(Buffer.from(data.replace(/^0x/, ''), 'hex'))

const REGISTER_FUNCTION: ExplainableFunction = {
  selector: '0x787c7cf2',
  signature: REGISTER,
  params: ['label', 'owner', 'resolver', 'secret'],
  does: 'Buy {label}.v1.orivonid.eth for good for {owner}, paying its fixed DAI price',
  note: 'Takes 800 DAI for 3 letters, 200 for 4, 10 for more, from the allowance you gave.',
  movesValue: true,
  grantsPower: false
}

/** A function whose selector viem computed, so no test takes the selector from the code it tests. */
function entry (signature: string, params: readonly string[], does: string, over: Partial<ExplainableFunction> = {}): ExplainableFunction {
  return { selector: toFunctionSelector(signature), signature, params, does, movesValue: false, grantsPower: false, ...over }
}

function call (signature: string, args: readonly unknown[]): Uint8Array {
  const abi = parseAbi([`function ${signature}` as never])
  return bytes(encodeFunctionData({ abi, args: args as never } as never))
}

describe('the registrar call, as a provider would explain it', () => {
  it('reads the frozen calldata into rows, a sentence and the flags', () => {
    const result = explainCall(REGISTER_FUNCTION, bytes(REGISTER_CALL))
    expect(result).toEqual({
      ok: true,
      call: {
        selector: '0x787c7cf2',
        signature: REGISTER,
        name: 'register',
        rows: [
          { name: 'label', type: 'string', value: { kind: 'string', value: 'qaregister' } },
          { name: 'owner', type: 'address', value: { kind: 'address', value: OWNER } },
          { name: 'resolver', type: 'address', value: { kind: 'address', value: RESOLVER } },
          { name: 'secret', type: 'bytes32', value: { kind: 'fixed-bytes', value: SECRET } }
        ],
        does: [
          { kind: 'text', text: 'Buy ' },
          { kind: 'value', param: 'label', value: { kind: 'string', value: 'qaregister' } },
          { kind: 'text', text: '.v1.orivonid.eth for good for ' },
          { kind: 'value', param: 'owner', value: { kind: 'address', value: OWNER } },
          { kind: 'text', text: ', paying its fixed DAI price' }
        ],
        note: 'Takes 800 DAI for 3 letters, 200 for 4, 10 for more, from the allowance you gave.',
        movesValue: true,
        grantsPower: false
      }
    })
  })

  it('has the selector keccak-256 gives for the signature', () => {
    expect(toFunctionSelector(REGISTER)).toBe('0x787c7cf2')
    expect(checkFunction(REGISTER_FUNCTION)).toEqual({ ok: true })
  })

  it('reads a function that holds a key it does not know, and leaves the key to the caller', () => {
    const wider: ExplainableFunction & { readonly danger: boolean } = { ...REGISTER_FUNCTION, danger: true }
    expect(explainCall(wider, bytes(REGISTER_CALL)).ok).toBe(true)
  })

  it('omits a note the entry does not carry', () => {
    const { note: _note, ...withoutNote } = REGISTER_FUNCTION
    const result = explainCall(withoutNote, bytes(REGISTER_CALL))
    expect(result.ok && result.call.note).toBeUndefined()
  })
})

describe('a function entry that breaks a rule', () => {
  const base = entry('f(address,uint256)', ['to', 'amount'], 'Send {amount} to {to}')

  it('is one that reads', () => {
    expect(checkFunction(base)).toEqual({ ok: true })
  })

  it.each([
    ['0X787C7CF2'], ['787c7cf2'], ['0x787C7CF2'], ['0x787c7c'], ['0x787c7cf2ff'], ['0x787c7cg2'], ['']
  ])('refuses the selector %j as not in its form', (selector) => {
    expect(checkFunction({ ...base, selector })).toEqual({ ok: false, reason: 'selector-form' })
  })

  it('refuses a selector that is not the hash of its signature', () => {
    expect(checkFunction({ ...base, selector: '0x787c7cf3' })).toEqual({ ok: false, reason: 'selector-not-hash' })
    expect(checkFunction({ ...base, selector: toFunctionSelector('f(address,uint128)') })).toEqual({ ok: false, reason: 'selector-not-hash' })
  })

  it.each([
    ['signature-name', '1f(address)'], ['signature-form', 'f(address,)'], ['unknown-type', 'f(uint)'], ['array-length', 'f(uint8[0])'],
    ['too-nested', 'f(uint8[][][][][])'], ['too-many-types', `f(${'bool,'.repeat(16)}bool)`], ['signature-too-long', `f((${'uint256,'.repeat(40)}uint8))`]
  ])('refuses a signature as %s: %s', (reason, signature) => {
    expect(checkFunction({ ...base, signature, selector: toFunctionSelector('f(address)') })).toEqual({ ok: false, reason })
  })

  it('refuses a list of names that is not one name for each top-level type', () => {
    expect(checkFunction({ ...base, params: ['to'] })).toEqual({ ok: false, reason: 'params-count' })
    expect(checkFunction({ ...base, params: ['to', 'amount', 'extra'] })).toEqual({ ok: false, reason: 'params-count' })
    expect(checkFunction({ ...base, params: [] })).toEqual({ ok: false, reason: 'params-count' })
  })

  it.each([['1x'], ['a-b'], [''], ['a'.repeat(33)], ['café'], ['a b'], ['$x']])('refuses the name %j', (name) => {
    expect(checkFunction({ ...base, params: [name, 'amount'], does: 'Send' })).toEqual({ ok: false, reason: 'param-name' })
  })

  it('takes names of 1 and of 32 characters, with an underscore first or inside', () => {
    expect(checkFunction({ ...base, params: ['_', 'a'.repeat(32)], does: 'Send' })).toEqual({ ok: true })
    expect(checkFunction({ ...base, params: ['a_1', 'B'], does: 'Send' })).toEqual({ ok: true })
  })

  it('refuses two params with one name', () => {
    expect(checkFunction({ ...base, params: ['to', 'to'], does: 'Send {to}' })).toEqual({ ok: false, reason: 'param-duplicate' })
  })

  it('takes a sentence of 1 to 100 characters, and no other', () => {
    expect(checkFunction({ ...base, does: '' })).toEqual({ ok: false, reason: 'does-length' })
    expect(checkFunction({ ...base, does: 'x'.repeat(100) })).toEqual({ ok: true })
    expect(checkFunction({ ...base, does: 'x'.repeat(101) })).toEqual({ ok: false, reason: 'does-length' })
    expect(checkFunction({ ...base, does: '\u{1f600}'.repeat(100) })).toEqual({ ok: true })
    expect(checkFunction({ ...base, does: '\u{1f600}'.repeat(101) })).toEqual({ ok: false, reason: 'does-length' })
  })

  it('counts a sentence by its template, not by what a placeholder fills in', () => {
    expect(checkFunction({ ...base, does: `${'x'.repeat(92)}{amount}` })).toEqual({ ok: true })
    expect(checkFunction({ ...base, does: `${'x'.repeat(93)}{amount}` })).toEqual({ ok: false, reason: 'does-length' })
  })

  it.each([['a\nb'], ['a\rb'], ['a\tb'], ['a b'], ['a b'], ['a\u0000b']])('refuses a sentence with a line break or a control character: %j', (does) => {
    expect(checkFunction({ ...base, does })).toEqual({ ok: false, reason: 'does-text' })
  })

  it.each([['Send {'], ['Send }'], ['Send {}'], ['Send {amount'], ['Send {{amount}}'], ['Send {am ount}'], ['Send { amount}'], ['Send {amount}}'], ['Send {1a}'], ['Send {a-b}'], ['{amount}{']])(
    'refuses a brace that is not a whole placeholder: %j',
    (does) => {
      expect(checkFunction({ ...base, does })).toEqual({ ok: false, reason: 'placeholder-form' })
    }
  )

  it('refuses a placeholder that names no param, and is case-sensitive about it', () => {
    expect(checkFunction({ ...base, does: 'Send {nobody}' })).toEqual({ ok: false, reason: 'placeholder-unknown' })
    expect(checkFunction({ ...base, does: 'Send {Amount}' })).toEqual({ ok: false, reason: 'placeholder-unknown' })
  })

  it('refuses a placeholder for a param that is bytes, an array or a tuple, and takes the six it can show', () => {
    const many = entry('f(bytes,uint256[],uint8[2],(uint8,bool),address,bool)', ['data', 'list', 'pair', 'tuple', 'who', 'flag'], 'x')
    for (const name of ['data', 'list', 'pair', 'tuple']) {
      expect(checkFunction({ ...many, does: `Do {${name}}` }), name).toEqual({ ok: false, reason: 'placeholder-type' })
    }
    expect(checkFunction({ ...many, does: 'Do {who} {flag}' })).toEqual({ ok: true })
    const scalars = entry('f(address,bool,uint8,int64,bytes4,string)', ['a', 'b', 'c', 'd', 'e', 'f'], '{a}{b}{c}{d}')
    expect(checkFunction(scalars)).toEqual({ ok: true })
    expect(checkFunction({ ...scalars, does: '{e}{f}' })).toEqual({ ok: true })
  })

  it('takes four placeholders and not five, counting one param used twice as two', () => {
    expect(checkFunction({ ...base, does: '{to}{to}{to}{to}' })).toEqual({ ok: true })
    expect(checkFunction({ ...base, does: '{to}{to}{to}{to}{to}' })).toEqual({ ok: false, reason: 'placeholder-count' })
    expect(checkFunction({ ...base, does: '{to} {amount} {to} {amount} {amount}' })).toEqual({ ok: false, reason: 'placeholder-count' })
  })

  it('takes a note of 1 to 300 characters of plain text, or none', () => {
    expect(checkFunction({ ...base, note: 'x' })).toEqual({ ok: true })
    expect(checkFunction({ ...base, note: 'x'.repeat(300) })).toEqual({ ok: true })
    expect(checkFunction({ ...base, note: '' })).toEqual({ ok: false, reason: 'note-length' })
    expect(checkFunction({ ...base, note: 'x'.repeat(301) })).toEqual({ ok: false, reason: 'note-length' })
    expect(checkFunction({ ...base, note: 'two\nlines' })).toEqual({ ok: false, reason: 'note-text' })
  })

  it('is refused by explainCall at the function stage, before the data is looked at', () => {
    expect(explainCall({ ...base, selector: '0x00000000' }, new Uint8Array(0))).toEqual({ ok: false, stage: 'function', reason: 'selector-not-hash' })
  })
})

describe('calldata that does not fit the function', () => {
  const send = entry('send(address,uint256)', ['to', 'amount'], 'Send {amount} to {to}')
  const good = call('send(address to, uint256 amount)', [OWNER, 5n])

  it('reads the call it was built from', () => {
    expect(explainCall(send, good).ok).toBe(true)
  })

  it('refuses data too short to hold a selector', () => {
    expect(explainCall(send, new Uint8Array(0))).toEqual({ ok: false, stage: 'calldata', reason: 'calldata-short' })
    expect(explainCall(send, good.subarray(0, 3))).toEqual({ ok: false, stage: 'calldata', reason: 'calldata-short' })
  })

  it('refuses the call of another function', () => {
    const other = call('approve(address spender, uint256 amount)', [OWNER, 5n])
    expect(explainCall(send, other)).toEqual({ ok: false, stage: 'calldata', reason: 'selector-differs' })
    const flipped = good.slice()
    flipped[3] = (flipped[3] ?? 0) ^ 1
    expect(explainCall(send, flipped)).toEqual({ ok: false, stage: 'calldata', reason: 'selector-differs' })
  })

  it('refuses arguments the decoder refuses, and says why', () => {
    expect(explainCall(send, Uint8Array.from([...good, 0]))).toEqual({ ok: false, stage: 'calldata', reason: 'trailing-data' })
    expect(explainCall(send, good.subarray(0, good.length - 1))).toEqual({ ok: false, stage: 'calldata', reason: 'short-data' })
    const dirty = good.slice()
    dirty[4] = 1
    expect(explainCall(send, dirty)).toEqual({ ok: false, stage: 'calldata', reason: 'dirty-address' })
  })

  it('refuses calldata over 16 KiB', () => {
    const big = entry('put(bytes)', ['data'], 'Store data')
    expect(explainCall(big, Uint8Array.from([...bytes(toFunctionSelector('put(bytes)')), ...new Uint8Array(MAX_CALLDATA_BYTES)]))).toEqual({ ok: false, stage: 'calldata', reason: 'calldata-too-long' })
  })
})

describe('the values a sentence and its rows carry', () => {
  it('keeps every digit of a number, spells an address with its checksum, and keeps the sign', () => {
    const fn = entry('f(address,uint256,int256,bool)', ['who', 'big', 'small', 'flag'], '{who} {big} {small} {flag}')
    const data = call('f(address who, uint256 big, int256 small, bool flag)', ['0x70997970c51812dc3a010c7d01b50e0d17dc79c8', (1n << 256n) - 1n, -(1n << 255n), true])
    const result = explainCall(fn, data)
    expect(result.ok && result.call.does.filter((part) => part.kind === 'value').map((part) => part.value)).toEqual([
      { kind: 'address', value: RESOLVER }, { kind: 'uint', value: (1n << 256n) - 1n }, { kind: 'int', value: -(1n << 255n) }, { kind: 'bool', value: true }
    ])
  })

  it('puts a fixed byte string and a string in a sentence as values', () => {
    const fn = entry('f(bytes4,string)', ['tag', 'text'], '{tag}:{text}')
    const result = explainCall(fn, call('f(bytes4 tag, string text)', ['0xdeadbeef', 'hi']))
    expect(result.ok && result.call.does).toEqual([
      { kind: 'value', param: 'tag', value: { kind: 'fixed-bytes', value: '0xdeadbeef' } }, { kind: 'text', text: ':' }, { kind: 'value', param: 'text', value: { kind: 'string', value: 'hi' } }
    ])
  })

  it('fills a placeholder once: a string that spells another placeholder stays a value', () => {
    const fn = entry('f(string,address)', ['note', 'to'], 'Say {note}')
    const result = explainCall(fn, call('f(string note, address to)', ['{to}', OWNER]))
    expect(result.ok && result.call.does).toEqual([{ kind: 'text', text: 'Say ' }, { kind: 'value', param: 'note', value: { kind: 'string', value: '{to}' } }])
  })

  it('writes no empty text between placeholders, and none at either end', () => {
    const fn = entry('f(uint8,uint8)', ['a', 'b'], '{a}{b}')
    const result = explainCall(fn, call('f(uint8 a, uint8 b)', [1, 2]))
    expect(result.ok && result.call.does.map((part) => part.kind)).toEqual(['value', 'value'])
  })

  it('gives a sentence with no placeholder as one text', () => {
    const fn = entry('claim()', [], 'Claim what is owed to you')
    const result = explainCall(fn, bytes(toFunctionSelector('claim()')))
    expect(result).toMatchObject({ ok: true, call: { name: 'claim', rows: [], does: [{ kind: 'text', text: 'Claim what is owed to you' }] } })
  })

  it('shows every param as a row, including the ones a sentence cannot hold', () => {
    const fn = entry('f(uint256[],(address,bool),bytes)', ['list', 'pair', 'data'], 'Do')
    const result = explainCall(fn, call('f(uint256[] list, (address, bool) pair, bytes data)', [[1n, 2n], [OWNER, false], '0xabcd']))
    expect(result.ok && result.call.rows.map((row) => [row.name, row.type, row.value.kind])).toEqual([
      ['list', 'uint256[]', 'array'], ['pair', '(address,bool)', 'tuple'], ['data', 'bytes', 'bytes']
    ])
  })

  it('carries the flags and the note through as given', () => {
    const fn = entry('f()', [], 'Do', { movesValue: true, grantsPower: true, note: 'Careful.' })
    expect(explainCall(fn, bytes(toFunctionSelector('f()')))).toMatchObject({ ok: true, call: { movesValue: true, grantsPower: true, note: 'Careful.' } })
  })
})

describe('what a function entry the provider sent cannot do to the reader', () => {
  it('leaves the entry as it was', () => {
    const copy = JSON.parse(JSON.stringify(REGISTER_FUNCTION)) as ExplainableFunction
    explainCall(REGISTER_FUNCTION, bytes(REGISTER_CALL))
    expect(REGISTER_FUNCTION).toEqual(copy)
  })

  it('does not hold on to the calldata it was given', () => {
    const data = bytes(REGISTER_CALL)
    const result = explainCall(REGISTER_FUNCTION, data)
    data.fill(0)
    expect(result.ok && result.call.rows[0]?.value).toEqual({ kind: 'string', value: 'qaregister' })
    const long = entry('put(bytes)', ['data'], 'Store')
    const stored = explainCall(long, call('put(bytes data)', ['0xabcd']))
    expect(stored.ok && stored.call.rows[0]?.value).toEqual({ kind: 'bytes', value: Uint8Array.of(0xab, 0xcd) })
  })
})

/** The wire form of a name, as ENS spells it inside a `bytes`. */
const wireOf = (name: string): string => `0x${[...name.split('.').flatMap((label) => [label.length.toString(16).padStart(2, '0'), Buffer.from(label).toString('hex')]), '00'].join('')}`

describe('a `show` hint: a bytes parameter that holds a name', () => {
  const SET_NAME = entry('setName(bytes,address)', ['name', 'owner'], 'Name {name} for {owner}', { show: { name: 'dns-name' } })
  const setName = (name: string): Uint8Array => call('setName(bytes name, address owner)', [wireOf(name), OWNER])

  it('reads the name into its row and into the sentence that names it', () => {
    const result = explainCall(SET_NAME, setName('alice.v1.orivonid.eth'))
    expect(result.ok && result.call.rows[0]).toEqual({ name: 'name', type: 'bytes', value: { kind: 'dns-name', value: 'alice.v1.orivonid.eth' } })
    expect(result.ok && result.call.does).toEqual([
      { kind: 'text', text: 'Name ' }, { kind: 'value', param: 'name', value: { kind: 'dns-name', value: 'alice.v1.orivonid.eth' } },
      { kind: 'text', text: ' for ' }, { kind: 'value', param: 'owner', value: { kind: 'address', value: OWNER } }
    ])
  })

  it('shows a name in a row although the sentence does not name it', () => {
    const quiet = entry('setName(bytes,address)', ['name', 'owner'], 'Name {owner}', { show: { name: 'dns-name' } })
    expect(explainCall(quiet, setName('alice.eth'))).toMatchObject({ ok: true, call: { rows: [{ value: { kind: 'dns-name', value: 'alice.eth' } }, { value: { kind: 'address' } }] } })
  })

  it('leaves a bytes parameter with no hint as bytes, and still refuses a placeholder for it', () => {
    const plain = entry('setName(bytes,address)', ['name', 'owner'], 'Name {owner}')
    expect(explainCall(plain, setName('alice.eth'))).toMatchObject({ ok: true, call: { rows: [{ value: { kind: 'bytes' } }, { value: { kind: 'address' } }] } })
    expect(checkFunction({ ...plain, does: 'Name {name}' })).toEqual({ ok: false, reason: 'placeholder-type' })
  })

  it('refuses a placeholder for a bytes parameter that another parameter, not it, has a hint for', () => {
    const other = entry('f(bytes,bytes)', ['one', 'two'], 'Name {two}', { show: { one: 'dns-name' } })
    expect(checkFunction(other)).toEqual({ ok: false, reason: 'placeholder-type' })
    expect(checkFunction({ ...other, does: 'Name {one}' })).toEqual({ ok: true })
  })

  it('refuses the hint of a parameter that is not bytes, that does not exist, or in a form it does not know', () => {
    const two = (show: Record<string, string>): ExplainableFunction => entry('setName(bytes,address)', ['name', 'owner'], 'Do', { show: show as NonNullable<ExplainableFunction['show']> })
    expect(checkFunction(two({ owner: 'dns-name' }))).toEqual({ ok: false, reason: 'show-form' })
    expect(checkFunction(two({ nobody: 'dns-name' }))).toEqual({ ok: false, reason: 'show-form' })
    expect(checkFunction(two({ name: 'ip-address' }))).toEqual({ ok: false, reason: 'show-form' })
    expect(checkFunction(entry('f(bytes[],bytes32)', ['list', 'word'], 'Do', { show: { list: 'dns-name' } }))).toEqual({ ok: false, reason: 'show-form' })
    expect(checkFunction(two({}))).toEqual({ ok: true })
  })

  it.each([
    ['a missing ending zero', '0x05616c696365'],
    ['a byte after the ending zero', '0x05616c69636500ff'],
    ['a label of 64 bytes', `0x40${'61'.repeat(64)}00`],
    ['a compression pointer', '0xc00c'],
    ['no bytes', '0x']
  ])('refuses the call, as data that does not fit, when the bytes hold %s', (_what, data) => {
    expect(explainCall(SET_NAME, call('setName(bytes name, address owner)', [data, OWNER]))).toEqual({ ok: false, stage: 'calldata', reason: 'dns-name' })
  })

  it('takes the name of the root as the empty text', () => {
    expect(explainCall(SET_NAME, call('setName(bytes name, address owner)', ['0x00', OWNER]))).toMatchObject({ ok: true, call: { rows: [{ value: { kind: 'dns-name', value: '' } }, expect.anything()] } })
  })
})

describe('a `calls` key: the items of a bytes[] parameter that are calls to the same contract', () => {
  const MULTICALL = entry('multicall(bytes[])', ['data'], 'Run several calls in one', { calls: 'data' })
  const items = ['0x12345678aa', '0x', '0xabcdef0000000000000000000000000000000000000000000000000000000000000001']
  const multicall = (data: readonly string[]): Uint8Array => call('multicall(bytes[] data)', [data])

  it('hands over each item, whole, in order', () => {
    const result = explainCall(MULTICALL, multicall(items))
    expect(result.ok && result.call.calls).toEqual(items.map((item) => bytes(item)))
    expect(result.ok && result.call.rows[0]?.value.kind).toBe('array')
  })

  it('finds the parameter among others', () => {
    const wide = entry('multicall(uint256,bytes[])', ['deadline', 'data'], 'Run {deadline}', { calls: 'data' })
    const result = explainCall(wide, call('multicall(uint256 deadline, bytes[] data)', [7n, items]))
    expect(result.ok && result.call.calls).toEqual(items.map((item) => bytes(item)))
  })

  it('has no items for a function that names none', () => {
    const plain = entry('multicall(bytes[])', ['data'], 'Run several calls in one')
    const result = explainCall(plain, multicall(items))
    expect(result.ok && 'calls' in result.call).toBe(false)
  })

  it('takes an empty list as no items', () => {
    const result = explainCall(MULTICALL, multicall([]))
    expect(result.ok && result.call.calls).toEqual([])
  })

  it('does not hold on to the calldata it was given', () => {
    const data = multicall(items)
    const result = explainCall(MULTICALL, data)
    data.fill(0)
    expect(result.ok && result.call.calls).toEqual(items.map((item) => bytes(item)))
  })

  it('refuses a name that is no parameter, and a parameter that is not a list of bytes', () => {
    expect(checkFunction({ ...MULTICALL, calls: 'nope' })).toEqual({ ok: false, reason: 'calls-unknown' })
    const wide = entry('multicall(uint256,bytes[],bytes32[],bytes[2],bytes)', ['a', 'b', 'c', 'd', 'e'], 'Do')
    expect(checkFunction({ ...wide, calls: 'b' })).toEqual({ ok: true })
    for (const name of ['a', 'c', 'd', 'e']) expect(checkFunction({ ...wide, calls: name }), name).toEqual({ ok: false, reason: 'calls-type' })
  })
})
