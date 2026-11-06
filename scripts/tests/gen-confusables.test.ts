import { describe, expect, it } from 'vitest'
import { parseConfusables, renderConfusables } from '../gen-confusables.mjs'

const HEADER = '﻿# confusables.txt\n# Date: 2026-08-06, 01:05:35 GMT\n# Version: 18.0.0\n\n'
const LINES = '0430 ;\t0061 ;\tMA\t# ( а → a ) CYRILLIC SMALL LETTER A → LATIN SMALL LETTER A\t# \n\n00BD ;\t006C 002F 0032 ;\tMA\t#* ( ½ → l/2 ) VULGAR FRACTION ONE HALF → ...\t# \n'

describe('gen-confusables', () => {
  it('reads the version, the date and every mapping, sorted by source', () => {
    const read = parseConfusables(HEADER + LINES, 1)
    expect(read.version).toBe('18.0.0')
    expect(read.date).toBe('2026-08-06')
    expect(read.rows).toEqual([['00BD', ['006C', '002F', '0032']], ['0430', ['0061']]])
  })

  it('writes the table as one string of source>target words', () => {
    const json = JSON.parse(renderConfusables(parseConfusables(HEADER + LINES, 1))) as { table: string, version: string, licence: string }
    expect(json.table).toBe('00BD>006C.002F.0032 0430>0061')
    expect(json.version).toBe('18.0.0')
    expect(json.licence).toMatch(/Unicode License/)
  })

  it.each([
    ['a line that is not a mapping', HEADER + 'not a mapping\n'],
    ['a table other than MA', HEADER + '0430 ;\t0061 ;\tSA\t# x\n'],
    ['a source mapped twice', HEADER + LINES + '0430 ;\t0062 ;\tMA\t# x\n'],
    ['no version line', '# Date: 2026-08-06\n0430 ;\t0061 ;\tMA\t# x\n']
  ])('refuses %s', (_why, text) => {
    expect(() => parseConfusables(text, 1)).toThrow(/confusables\.txt/)
  })

  it('refuses a file with far fewer rows than the table holds', () => {
    expect(() => parseConfusables(HEADER + LINES)).toThrow(/only 2 rows/)
  })
})
