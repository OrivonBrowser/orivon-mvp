import { describe, expect, it } from 'vitest'
import { MAX_YES_ANSWERS, YesBook } from '../yes-book.js'

const A = 'site:https://a.example'
const B = 'site:https://b.example'
const CID = 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const OTHER = 'bafkreibbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

describe('the yes the person gave', () => {
  it('is kept for that caller and that folder alone', () => {
    const book = new YesBook()
    book.remember(A, CID)
    expect(book.has(A, CID)).toBe(true)
    expect(book.has(B, CID)).toBe(false)
    expect(book.has(A, OTHER)).toBe(false)
  })

  it('is forgotten for one folder, or for every folder of a caller', () => {
    const book = new YesBook()
    book.remember(A, CID)
    book.remember(A, OTHER)
    book.remember(B, CID)
    book.forget(A, CID)
    expect(book.has(A, CID)).toBe(false)
    expect(book.has(A, OTHER)).toBe(true)
    book.forgetCaller(A)
    expect(book.has(A, OTHER)).toBe(false)
    expect(book.has(B, CID)).toBe(true)
  })

  it('does not take a caller whose name starts with another\'s for that caller', () => {
    const book = new YesBook()
    book.remember('site:https://a.example.org', CID)
    book.forgetCaller('site:https://a.example')
    expect(book.has('site:https://a.example.org', CID)).toBe(true)
  })

  it('is not a yes any more once a partition of the caller was retired since it was given', () => {
    const book = new YesBook()
    book.remember(A, CID, 2)
    expect(book.has(A, CID, 2)).toBe(true)
    expect(book.has(A, CID, 3)).toBe(false)
    expect(book.has(A, CID)).toBe(false)
    book.remember(A, CID, 3)
    expect(book.has(A, CID, 3)).toBe(true)
  })

  it('keeps no more than its bound, and the oldest goes first', () => {
    const book = new YesBook()
    for (let i = 0; i <= MAX_YES_ANSWERS; i += 1) book.remember(A, `cid-${String(i)}`)
    expect(book.size).toBe(MAX_YES_ANSWERS)
    expect(book.has(A, 'cid-0')).toBe(false)
    expect(book.has(A, `cid-${String(MAX_YES_ANSWERS)}`)).toBe(true)
  })

  it('counts a yes given again as the newest, not as another', () => {
    const book = new YesBook()
    book.remember(A, 'cid-0')
    for (let i = 1; i < MAX_YES_ANSWERS; i += 1) book.remember(A, `cid-${String(i)}`)
    book.remember(A, 'cid-0')
    book.remember(A, 'cid-new')
    expect(book.has(A, 'cid-0')).toBe(true)
    expect(book.has(A, 'cid-1')).toBe(false)
  })

  it('is all forgotten at once when cached data is cleared: the files the yes was for are gone from the node', () => {
    const book = new YesBook()
    book.remember(A, CID)
    book.remember(B, OTHER, 4)
    book.clear()
    expect(book.size).toBe(0)
    expect(book.has(A, CID)).toBe(false)
    expect(book.has(B, OTHER, 4)).toBe(false)
    book.remember(A, CID)
    expect(book.has(A, CID)).toBe(true)
  })
})
