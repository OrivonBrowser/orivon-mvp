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

describe('skeletonOf, a character the table reads as one it reads again', () => {
  it.each([
    ['\uA76B', '3'], ['\u2CC5', '3'], ['\u2CCD', '3'], ['\u10F3', '3'], ['\u2375', 'w'], ['\u2CB1', 'w'], ['\uA7B7', 'w'],
    ['\uAB7C', 'e'], ['\u13FC', 'b'], ['\u2C83', 'b'], ['\u03E9', '2'], ['\u1D24', '2'], ['\uAB7A', 'a']
  ])('reads %j as %j, the letter at the end of the chain', (char, reads) => {
    expect(skeletonOf(char)).toBe(reads)
  })

  it('reads every character the table names to a skeleton that reads as itself', () => {
    const named = table.table.split(' ').map((word) => String.fromCodePoint(parseInt(word.split('>')[0] ?? '', 16)))
    const unsettled = named.filter((char) => skeletonOf(skeletonOf(char)) !== skeletonOf(char))
    expect(unsettled).toEqual([])
  })
})

describe('the question marks and the warning sign the table leaves out', () => {
  it.each([['\u203D', '?'], ['\u2E2E', '?'], ['\u00BF', '?'], ['\u1367', '?'], ['\u2370', '?'], ['\u26A0', '!'], ['\u26A0\uFE0F', '!']])('reads %j as %j', (char, reads) => {
    expect(skeletonOf(char)).toBe(reads)
  })
})
