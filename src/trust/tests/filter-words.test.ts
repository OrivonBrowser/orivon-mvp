import { describe, expect, it } from 'vitest'
import { blockedLine, listNote } from '../filter-words.js'

describe('blockedLine', () => {
  it('counts the requests cancelled and names where the lists come from', () => {
    expect(blockedLine(3)).toBe('Blocked 3 requests (Web3 Score block lists)')
    expect(blockedLine(1)).toBe('Blocked 1 request (Web3 Score block lists)')
    expect(blockedLine(1204)).toBe('Blocked 1204 requests (Web3 Score block lists)')
  })

  it('says nothing when nothing was blocked', () => {
    expect(blockedLine(0)).toBeUndefined()
    expect(blockedLine(undefined)).toBeUndefined()
  })
})

describe('listNote', () => {
  it('counts the rules of a list the browser holds', () => {
    expect(listNote({ kind: 'held', rules: 12_345 })).toBe('12,345 rules')
    expect(listNote({ kind: 'held', rules: 1 })).toBe('1 rule')
  })

  it('says why a provider has no list in use, and nothing before it was asked', () => {
    expect(listNote({ kind: 'none' })).toBe('none published')
    expect(listNote({ kind: 'unusable' })).toBe('cannot be used')
    expect(listNote({ kind: 'unreachable' })).toBe('could not be read')
    expect(listNote(undefined)).toBeUndefined()
  })
})
