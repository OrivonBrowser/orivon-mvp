import { describe, expect, it } from 'vitest'
import { runConformance } from '../conformance.js'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'
import type { TypeSpec } from '../type-spec.js'

// An amount of wei is a hexadecimal quantity in ETH_NET_0_1 and GNOSIS_NET_0_1, and the shape check says so for every provider: a decimal
// string, a leading zero or an empty `0x` is refused whoever answered and whatever the module's words promise. net-answer-forms.test.ts holds
// the browser's own providers to the same form; this file holds the check every other provider meets.
const registry = createOfficialRegistry()
const byCode = (code: string) => OFFICIAL_MODULES.find((module) => module.code === code)
const CODES = ['ETH_NET_0_1', 'GNOSIS_NET_0_1'] as const

const ADDRESS = '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d'
const HASH = `0x${'ab'.repeat(32)}`

/** The ways an amount is written wrong: what a client gives that does not follow the JSON-RPC's form, and what a page might send. */
const WRONG: ReadonlyArray<readonly [string, unknown]> = [
  ['a decimal string', '1000000000000000000'],
  ['a decimal string of one digit', '5'],
  ['a leading zero', '0x01'],
  ['a double zero', '0x00'],
  ['an empty 0x', '0x'],
  ['65 digits', `0x${'f'.repeat(65)}`],
  ['an upper case prefix', '0X1'],
  ['a number', 1000]
]

/** An answer or an argument with `value` set at `at`, a path of keys and list positions. */
function withValue<T> (base: T, at: ReadonlyArray<string | number>, value: unknown): T {
  const copy = structuredClone(base)
  let node = copy as Record<string | number, unknown>
  for (const step of at.slice(0, -1)) node = node[step] as Record<string | number, unknown>
  node[at[at.length - 1] as string | number] = value
  return copy
}

interface Answer {
  readonly fn: string
  /** An answer the module allows. */
  readonly sample: unknown
  /** Where in it an amount stands. */
  readonly amounts: ReadonlyArray<ReadonlyArray<string | number>>
  readonly codes: readonly (typeof CODES[number])[]
}

const RECEIPT = {
  transactionHash: HASH, blockHash: HASH, blockNumber: 1, status: 1, gasUsed: 21_000, effectiveGasPrice: '0x3b9aca00', contractAddress: null,
  logs: [{ address: ADDRESS, topics: [HASH], data: new Uint8Array([1]), blockNumber: 1, transactionHash: HASH, logIndex: 0, removed: false }]
}
const ANSWERS: readonly Answer[] = [
  { fn: 'getBalance', sample: '0xde0b6b3a7640000', amounts: [[]], codes: CODES },
  { fn: 'getTransactionReceipt', sample: RECEIPT, amounts: [['effectiveGasPrice']], codes: CODES },
  { fn: 'gasPrice', sample: '0x3b9aca00', amounts: [[]], codes: ['ETH_NET_0_1'] },
  { fn: 'maxPriorityFeePerGas', sample: '0x0', amounts: [[]], codes: ['ETH_NET_0_1'] },
  { fn: 'feeHistory', sample: { oldestBlock: 1, baseFeePerGas: ['0x7', '0x8'], gasUsedRatio: [0.5], reward: [['0x1', '0x2']] }, amounts: [['baseFeePerGas', 1], ['reward', 0, 1]], codes: ['ETH_NET_0_1'] },
  {
    fn: 'getBlock',
    sample: { number: 1, hash: HASH, parentHash: HASH, timestamp: 1, gasLimit: 1, gasUsed: 1, baseFeePerGas: '0x7', miner: ADDRESS, transactions: [HASH] },
    amounts: [['baseFeePerGas']],
    codes: ['ETH_NET_0_1']
  },
  {
    fn: 'getTransaction',
    sample: { hash: HASH, blockHash: HASH, blockNumber: 1, from: ADDRESS, to: ADDRESS, nonce: 0, value: '0x1', gas: 21_000, gasPrice: '0x7', maxFeePerGas: '0x9', maxPriorityFeePerGas: '0x1', input: new Uint8Array(), type: 2 },
    amounts: [['value'], ['gasPrice'], ['maxFeePerGas'], ['maxPriorityFeePerGas']],
    codes: ['ETH_NET_0_1']
  },
  {
    fn: 'getProof',
    sample: { address: ADDRESS, balance: '0x1', nonce: 0, codeHash: HASH, storageHash: HASH, accountProof: [], storageProof: [] },
    amounts: [['balance']],
    codes: ['ETH_NET_0_1']
  }
]

describe.each(CODES)('%s: an amount in an answer', (code) => {
  for (const { fn, sample, amounts, codes } of ANSWERS.filter((answer) => answer.codes.includes(code))) {
    describe(fn, () => {
      it('is accepted in the form of the JSON-RPC', () => {
        expect(registry.checkResult(code, fn, sample)).toMatchObject({ ok: true })
      })

      for (const at of amounts) {
        const where = at.length === 0 ? 'the answer' : at.join('.')
        it.each(WRONG)(`${where}: refuses %s`, (_label, wrong) => {
          const checked = registry.checkResult(code, fn, at.length === 0 ? wrong : withValue(sample, at, wrong))
          expect(checked.ok).toBe(false)
        })

        it(`${where}: accepts zero, the largest 256-bit value and upper case digits`, () => {
          for (const good of ['0x0', `0x${'f'.repeat(64)}`, '0xDE0B6B3A7640000']) {
            expect(registry.checkResult(code, fn, at.length === 0 ? good : withValue(sample, at, good)).ok, good).toBe(true)
          }
        })
      }

      it('says which field is wrong and never the value', () => {
        const wrong = '12345678901234567890'
        const at = amounts[0] ?? []
        const checked = registry.checkResult(code, fn, at.length === 0 ? wrong : withValue(sample, at, wrong))
        expect(checked).toMatchObject({ ok: false, reason: expect.stringContaining('not a hexadecimal quantity') })
        expect(JSON.stringify(checked)).not.toContain(wrong)
      })
    })
  }

  it('is never null where the module does not say it may be', () => {
    expect(registry.checkResult(code, 'getBalance', null).ok).toBe(false)
    expect(registry.checkResult(code, 'getTransactionReceipt', withValue(RECEIPT, ['effectiveGasPrice'], null)).ok).toBe(false)
  })

  it('is not asked of a function the module does not have', () => {
    const missing = ANSWERS.filter((answer) => !answer.codes.includes(code)).map((answer) => answer.fn)
    for (const fn of missing) expect(registry.checkResult(code, fn, '0x1').ok, fn).toBe(false)
  })
})

describe.each(CODES)('%s: an amount in an argument', (code) => {
  const FIELDS = ['value', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas']
  const ARGUMENTS: Array<{ fn: string, transaction: Record<string, unknown> }> = [{ fn: 'call', transaction: { to: ADDRESS, value: '0x1', gasPrice: '0x7' } }, ...(code === 'ETH_NET_0_1' ? [{ fn: 'estimateGas', transaction: { to: ADDRESS, value: '0x1' } }] : [])]

  for (const { fn, transaction } of ARGUMENTS) {
    for (const field of FIELDS) {
      it.each(WRONG)(`${fn} ${field}: refuses %s`, (_label, wrong) => {
        expect(registry.checkCall(code, fn, [{ ...transaction, [field]: wrong }]).ok).toBe(false)
      })

      it(`${fn} ${field}: accepts a quantity, and the field may be left out`, () => {
        expect(registry.checkCall(code, fn, [{ ...transaction, [field]: '0xde0b6b3a7640000' }]).ok).toBe(true)
        const without = { ...transaction, [field]: '0x1' }
        delete without[field]
        expect(registry.checkCall(code, fn, [without]).ok).toBe(true)
      })
    }
  }

  it('leaves gas and the nonce the integers the module says they are', () => {
    expect(registry.checkCall(code, 'call', [{ to: ADDRESS, gas: 21_000, nonce: 3 }]).ok).toBe(true)
    expect(registry.checkCall(code, 'call', [{ to: ADDRESS, gas: '0x5208' }]).ok).toBe(false)
    expect(registry.checkCall(code, 'call', [{ to: ADDRESS, nonce: '0x3' }]).ok).toBe(false)
  })
})

interface Leaf { readonly path: string, readonly quantity: boolean, readonly name: string }

/** Every string of a type with the path it stands at, in the notation the module's authors read: `.field`, `[]` for a list, `?` for a nullable; `name` is the field or argument that holds it. */
function stringsOf (type: TypeSpec, path: string, name: string, out: Leaf[]): void {
  switch (type.kind) {
    case 'string': out.push({ path, quantity: type.format === 'quantity', name }); return
    case 'nullable': stringsOf(type.of, `${path}?`, name, out); return
    case 'array': stringsOf(type.items, `${path}[]`, name, out); return
    case 'object': for (const [field, inner] of Object.entries(type.fields)) stringsOf(inner, `${path}.${field}`, field, out); return
    default:
  }
}

function stringsOfModule (code: string): Leaf[] {
  const out: Leaf[] = []
  for (const [fn, spec] of Object.entries(byCode(code)?.functions ?? {})) {
    for (const arg of spec.args) stringsOf(arg.type, `${fn}(${arg.name})`, arg.name, out)
    if (spec.result.kind !== 'stream') stringsOf(spec.result, `${fn}=>`, fn, out)
  }
  return out
}

/** The amounts of one transaction, wherever it stands. */
const transactionAmounts = (at: string): readonly string[] => [
  `${at}.value`, `${at}.gasPrice?`, `${at}.maxFeePerGas?`, `${at}.maxPriorityFeePerGas?`, `${at}.v`, `${at}.maxFeePerBlobGas`, `${at}.authorizationList[].chainId`, `${at}.authorizationList[].nonce`
]

describe('which strings of the two network modules are quantities', () => {
  const EXPECTED: Readonly<Record<string, readonly string[]>> = {
    ETH_NET_0_1: [
      'getBalance=>',
      'call(transaction).gasPrice', 'call(transaction).maxFeePerGas', 'call(transaction).maxPriorityFeePerGas', 'call(transaction).value',
      'estimateGas(transaction).gasPrice', 'estimateGas(transaction).maxFeePerGas', 'estimateGas(transaction).maxPriorityFeePerGas', 'estimateGas(transaction).value',
      'gasPrice=>', 'maxPriorityFeePerGas=>',
      'feeHistory=>.baseFeePerGas[]', 'feeHistory=>.reward?[][]',
      'getBlock=>?.baseFeePerGas?', 'getBlock=>?.difficulty', 'getBlock=>?.totalDifficulty', 'getBlock=>?.withdrawals[].amount',
      ...transactionAmounts('getBlock=>?.fullTransactions[]'),
      ...transactionAmounts('getTransaction=>?'),
      'getTransactionReceipt=>?.effectiveGasPrice', 'getTransactionReceipt=>?.blobGasPrice',
      'getProof=>.balance'
    ],
    GNOSIS_NET_0_1: [
      'getBalance=>',
      'call(transaction).gasPrice', 'call(transaction).maxFeePerGas', 'call(transaction).maxPriorityFeePerGas', 'call(transaction).value',
      'getTransactionReceipt=>?.effectiveGasPrice', 'getTransactionReceipt=>?.blobGasPrice'
    ]
  }

  it.each(CODES)('%s holds exactly the amounts the module names to the form, in arguments and answers', (code) => {
    expect(stringsOfModule(code).filter((entry) => entry.quantity).map((entry) => entry.path).sort()).toEqual([...(EXPECTED[code] ?? [])].sort())
  })

  it.each(CODES)('%s leaves no string named like an amount in a free form', (code) => {
    // A storage proof's value is a word of storage (the module reads it as bytes elsewhere), not an amount of wei.
    const EXEMPT = new Set(['getProof=>.storageProof[].value'])
    const loose = stringsOfModule(code).filter((entry) => !entry.quantity && /fee|price|balance|value/i.test(entry.name) && !EXEMPT.has(entry.path))
    expect(loose.map((entry) => entry.path)).toEqual([])
  })

  it('both modules say it in their words', () => {
    for (const code of CODES) expect(byCode(code)?.behaviour.text, code).toMatch(/hexadecimal quantities.*0x, then digits with no leading zero \(0x0 for zero\), at most 64 of them/)
  })
})

describe.each(CODES)('%s: the vectors of the form', (code) => {
  const module = byCode(code)
  const vectors = (module?.behaviour.vectors ?? []).filter((vector) => vector.fn === 'call' && vector.live !== true)

  it.each([['a decimal string', '1000000000000000000'], ['a leading zero', '0x01'], ['an empty 0x', '0x']])('has one for %s, which the shape check refuses before any provider is asked', (_label, value) => {
    const found = vectors.find((vector) => (vector.args[0] as { value?: string }).value === value)
    expect(found).toMatchObject({ expect: { kind: 'error', code: 'invalid' } })
    expect(registry.checkCall(code, 'call', found?.args ?? []).ok).toBe(false)
  })

  it('is passed without the provider being asked, since the shape check refuses the call first', async () => {
    const asked: Array<[string, readonly unknown[]]> = []
    const report = await runConformance(module!, async (fn, args) => {
      asked.push([fn, args])
      throw Object.assign(new Error('refused'), { code: 'invalid' })
    })
    expect(report.failed.filter((entry) => entry.fn === 'call')).toEqual([])
    const amounts = vectors.map((vector) => (vector.args[0] as { value?: string }).value)
    expect(asked.filter(([fn, args]) => fn === 'call' && amounts.includes((args[0] as { value?: string }).value))).toEqual([])
  })
})
