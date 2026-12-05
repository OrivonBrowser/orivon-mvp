import { describe, expect, it } from 'vitest'
import { declareReadingWarnings, readingWarningsOf } from '../reading-warnings.js'

const BYTES = new Uint8Array([1, 2, 3])

describe('the table of the warnings a decoder gives for its payload types', () => {
  it('gives the warnings of the reader declared for the payload type, with the scope it was asked in', () => {
    declareReadingWarnings(['table-test-a', 'table-test-b'], (payload, scope) => [`${payload.length} bytes`, scope.btc?.network ?? 'no network'])
    expect(readingWarningsOf('table-test-a', BYTES, {})).toEqual(['3 bytes', 'no network'])
    expect(readingWarningsOf('table-test-b', BYTES, { btc: { network: 'testnet' } })).toEqual(['3 bytes', 'testnet'])
  })

  it('gives none for a payload type nobody declared', () => {
    expect(readingWarningsOf('table-test-unknown', BYTES, {})).toEqual([])
  })

  it('refuses a second declaration for a payload type, so two decoders never claim one', () => {
    declareReadingWarnings(['table-test-c'], () => ['one'])
    expect(() => declareReadingWarnings(['table-test-c'], () => ['two'])).toThrow('already declared')
    expect(readingWarningsOf('table-test-c', BYTES, {})).toEqual(['one'])
  })

  it('gives none when the reader throws, so a payload it chokes on never takes the request down', () => {
    declareReadingWarnings(['table-test-d'], () => { throw new Error('unreadable') })
    expect(readingWarningsOf('table-test-d', BYTES, {})).toEqual([])
  })
})
