import { describe, expect, it } from 'vitest'
import { isFromHost } from '../host-messages.js'

describe('isFromHost, for a question about whether a reader\'s word counts', () => {
  it('accepts a row and a number', () => {
    expect(isFromHost({ type: 'reader-word', id: 3, row: 'https://reader.example#ipfs@ipfs' })).toBe(true)
  })

  it.each([
    ['an id that is not a count', { id: -1 }],
    ['an id that is missing', { id: undefined }],
    ['a row that is not text', { row: 5 }],
    ['an empty row', { row: '' }],
    ['a row longer than any row id', { row: 'a'.repeat(513) }]
  ])('refuses a question with %s', (_what, fields) => {
    expect(isFromHost({ type: 'reader-word', id: 3, row: 'https://reader.example#ipfs@ipfs', ...fields })).toBe(false)
  })
})
