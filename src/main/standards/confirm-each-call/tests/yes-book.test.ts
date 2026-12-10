import { describe, expect, it } from 'vitest'
import { MAX_YES_ANSWERS, YesBook } from '../yes-book.js'

const A = 'site:https://a.example'
const B = 'site:https://b.example'
const ADDRESS = 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const OTHER = 'bafkreibbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const GROUP = 'standard:IPFS_0_2:publish'
const ANOTHER = 'standard:SWARM_0_2:publish'

describe('the yes the person gave', () => {
  it('is kept for that caller, that address and that standard group alone', () => {
    const book = new YesBook()
    book.remember(A, ADDRESS, 0, GROUP)
    expect(book.has(A, ADDRESS, 0, GROUP)).toBe(true)
    expect(book.has(B, ADDRESS, 0, GROUP)).toBe(false)
    expect(book.has(A, OTHER, 0, GROUP)).toBe(false)
    expect(book.has(A, ADDRESS, 0, ANOTHER)).toBe(false)
  })

  it('is not a yes any more once a partition of the caller was retired since it was given', () => {
    const book = new YesBook()
    book.remember(A, ADDRESS, 2, GROUP)
    expect(book.has(A, ADDRESS, 2, GROUP)).toBe(true)
    expect(book.has(A, ADDRESS, 3, GROUP)).toBe(false)
    expect(book.has(A, ADDRESS, 0, GROUP)).toBe(false)
    book.remember(A, ADDRESS, 3, GROUP)
    expect(book.has(A, ADDRESS, 3, GROUP)).toBe(true)
  })

  it('keeps no more than its bound, and the oldest goes first', () => {
    const book = new YesBook()
    for (let i = 0; i <= MAX_YES_ANSWERS; i += 1) book.remember(A, `address-${String(i)}`, 0, GROUP)
    expect(book.size).toBe(MAX_YES_ANSWERS)
    expect(book.has(A, 'address-0', 0, GROUP)).toBe(false)
    expect(book.has(A, `address-${String(MAX_YES_ANSWERS)}`, 0, GROUP)).toBe(true)
  })

  it('counts a yes given again as the newest, not as another', () => {
    const book = new YesBook()
    book.remember(A, 'address-0', 0, GROUP)
    for (let i = 1; i < MAX_YES_ANSWERS; i += 1) book.remember(A, `address-${String(i)}`, 0, GROUP)
    book.remember(A, 'address-0', 0, GROUP)
    book.remember(A, 'address-new', 0, GROUP)
    expect(book.has(A, 'address-0', 0, GROUP)).toBe(true)
    expect(book.has(A, 'address-1', 0, GROUP)).toBe(false)
  })

  it('is all forgotten at once when cached data is cleared: the files the yes was for are gone from the node', () => {
    const book = new YesBook()
    book.remember(A, ADDRESS, 0, GROUP)
    book.remember(B, OTHER, 4, ANOTHER)
    book.clear()
    expect(book.size).toBe(0)
    expect(book.has(A, ADDRESS, 0, GROUP)).toBe(false)
    expect(book.has(B, OTHER, 4, ANOTHER)).toBe(false)
    book.remember(A, ADDRESS, 0, GROUP)
    expect(book.has(A, ADDRESS, 0, GROUP)).toBe(true)
  })
})
