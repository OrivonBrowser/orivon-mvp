import { describe, expect, it } from 'vitest'
import { MAX_OWN_INDEXES_PER_REQUEST } from '../../../../wallet/account.js'
import { readOwnIndexes } from '../btc-paths.js'

describe('the own indexes a request names', () => {
  it('are none when absent, and the distinct indexes of a list, in the order given', () => {
    expect(readOwnIndexes(undefined)).toEqual([])
    expect(readOwnIndexes([])).toEqual([])
    expect(readOwnIndexes([4, 1, 4, 2 ** 31 - 1, 0])).toEqual([4, 1, 2 ** 31 - 1, 0])
  })

  it('are null for anything that is not a list of at most the most a wallet keeps of whole indexes below the hardened range', () => {
    const full = Array.from({ length: MAX_OWN_INDEXES_PER_REQUEST }, (_, at) => at)
    expect(readOwnIndexes(full)).toEqual(full)
    const holed: number[] = []
    holed[1] = 1
    for (const bad of [holed, new Array<number>(2), null, 7, '1', {}, [...full, 100], [-1], [1.5], [Number.NaN], [2 ** 31], [Number.MAX_SAFE_INTEGER + 1], ['1'], [null], [[1]]]) expect(readOwnIndexes(bad), JSON.stringify(bad)).toBeNull()
  })
})
