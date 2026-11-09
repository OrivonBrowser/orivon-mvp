import { describe, expect, it } from 'vitest'
import table from '../confusables.json'
import { CONFUSABLES_VERSION, skeletonOf } from '../confusables.js'

describe('skeletonOf', () => {
  it('reads letters of other scripts as the Latin letters they draw', () => {
    expect(skeletonOf('асе')).toBe('ace')
    expect(skeletonOf('Ꮃ')).toBe('W')
    expect(skeletonOf('३')).toBe('3')
  })

  it('is case-sensitive, as the table is: a capital I draws as an l', () => {
    expect(skeletonOf('I')).toBe('l')
    expect(skeletonOf('i')).toBe('i')
  })

  it('leaves what the table does not name as it is', () => {
    expect(skeletonOf('Audited 3')).toBe('Audited 3')
  })

  it('drops the characters that draw as nothing, and composes nothing back', () => {
    expect(skeletonOf('a​b⁠c')).toBe('abc')
    expect(skeletonOf('é')).toBe('é')
  })

  it('reads one character as several where the table does', () => {
    expect(skeletonOf('½')).toBe('l/2')
  })

  it('is idempotent on a plain word', () => {
    expect(skeletonOf(skeletonOf('Web3'))).toBe(skeletonOf('Web3'))
  })
})

describe('the table', () => {
  it('names the Unicode version and holds the whole MA table', () => {
    expect(CONFUSABLES_VERSION).toBe(table.version)
    expect(table.table.split(' ').length).toBeGreaterThan(6000)
  })
})

describe('the lookalikes the table leaves out', () => {
  it.each([
    ['❗', '!'], ['❓', '?'], ['ᴇ', 'e'], ['т', 't'], ['з', '3'], ['¡', '!']
  ])('reads %j as %j', (char, reads) => {
    expect(skeletonOf(char)).toBe(reads)
  })
})
