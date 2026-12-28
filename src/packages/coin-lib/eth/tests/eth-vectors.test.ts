import { describe, expect, it } from 'vitest'
import { walletMismatches, vectors, type EthVectorTable } from './vector-rows.js'

/** The table with one hexadecimal digit of one field of the first row of a section changed. */
function mutated (section: 'messages' | 'typedData' | 'transactions' | 'lists', field: string): EthVectorTable {
  const copy = structuredClone(vectors)
  const row = copy[section][0] as unknown as Record<string, string>
  const value = row[field] ?? ''
  row[field] = `${value.slice(0, -1)}${value.endsWith('1') ? '2' : '1'}`
  return copy
}

describe('published Ethereum vectors', () => {
  it('are reproduced in every row by the payload layer', () => {
    expect(walletMismatches(vectors)).toEqual([])
  })

  it('cover each kind of payload, with published rows among them', () => {
    expect(vectors.addresses).toHaveLength(8)
    expect(vectors.messages.length).toBeGreaterThanOrEqual(4)
    expect(vectors.typedData.length).toBeGreaterThanOrEqual(5)
    expect(vectors.transactions.map((row) => row.fields.type).sort()).toEqual([0, 0, 2, 2, 2])
    expect(vectors.transactions.some((row) => row.accessList === true)).toBe(true)
    expect(vectors.lists.filter((row) => row.list === 'eth-ledger-live')).toHaveLength(3)
    expect(vectors.lists.filter((row) => row.list === 'eth-legacy')).toHaveLength(3)
  })

  it.each([
    ['messages', 'signature'], ['typedData', 'signature'], ['typedData', 'digest'], ['transactions', 'signingHash'], ['lists', 'address']
  ] as const)('fail on a changed %s %s', (section, field) => {
    expect(walletMismatches(mutated(section, field))).not.toEqual([])
  })

  it('fail on a changed signed transaction', () => {
    const copy = structuredClone(vectors)
    const row = copy.transactions[1] as { signedTransaction: string }
    row.signedTransaction = row.signedTransaction.replace(/.$/, (digit) => digit === '8' ? '9' : '8')
    expect(walletMismatches(copy)).not.toEqual([])
  })
})
