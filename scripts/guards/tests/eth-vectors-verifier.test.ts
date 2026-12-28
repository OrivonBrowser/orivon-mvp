import { describe, expect, it } from 'vitest'
import { REQUIRED_MODULES } from '../vectors.mjs'
import { MINIMUM, verify } from '../vectors/eth-vectors.mjs'
import ethModule from '../../../src/standards/official/eth-0-1.json'
import table from '../../../src/standards/coins/eth-0-1.vectors.json'

type Table = Record<string, Array<Record<string, unknown>>>
type Module = { behaviour: { vectors: Array<{ fn: string, expect: { kind: string, value?: unknown } }> } }

/** The table with the last character of one field of the first row of `section` changed. */
function changed (section: string, field: string): Table {
  const copy = structuredClone(table) as unknown as Table
  const row = (copy[section] as Array<Record<string, unknown>>)[0] as Record<string, unknown>
  const value = String(row[field] ?? '')
  row[field] = `${value.slice(0, -1)}${value.endsWith('1') ? '2' : '1'}`
  return copy
}

describe('eth-vectors.mjs', () => {
  it('reproduces every row of the table and every signing vector of the module independently', () => {
    const result = verify()
    expect(result.failures).toEqual([])
    expect(result.rows).toBe(MINIMUM)
  })

  it('is on the list of modules that must exist, at no less than its own minimum', () => {
    expect(REQUIRED_MODULES.find(([name]) => name === 'eth-vectors.mjs')?.[1]).toBeGreaterThanOrEqual(MINIMUM)
  })

  const mutations: ReadonlyArray<readonly [string, string]> = [
    ['addresses', 'address'], ['messages', 'signature'], ['messages', 'digest'], ['typedData', 'domainSeparator'], ['typedData', 'structHash'],
    ['typedData', 'digest'], ['typedData', 'signature'], ['transactions', 'signingHash'], ['transactions', 'signingData'], ['transactions', 'signedTransaction'], ['lists', 'address']
  ]
  for (const [section, field] of mutations) {
    it(`fails on a changed ${field} of a ${section} row`, () => {
      expect(verify(changed(section, field)).failures.length).toBeGreaterThan(0)
    })
  }

  it('fails on a changed signed transaction that carries an access list', () => {
    const copy = structuredClone(table) as unknown as Table
    const row = (copy.transactions as Array<Record<string, unknown>>).find((candidate) => candidate.accessList === true) as Record<string, string>
    row.signedTransaction = `${(row.signedTransaction ?? '').slice(0, -1)}0`
    expect(verify(copy).failures.length).toBeGreaterThan(0)
  })

  it('fails on a changed expectation of the module', () => {
    const copy = structuredClone(ethModule) as unknown as Module
    const vector = copy.behaviour.vectors.find((entry) => entry.fn === 'signMessage' && entry.expect.kind === 'equals')
    vector!.expect.value = `${String(vector!.expect.value).slice(0, -2)}1c`
    expect(verify(table, copy).failures.length).toBeGreaterThan(0)
  })

  it('fails on a row that was removed from the table', () => {
    const copy = structuredClone(table) as unknown as Table
    copy.lists = []
    expect(verify(copy).rows).toBeLessThan(MINIMUM)
  })
})
