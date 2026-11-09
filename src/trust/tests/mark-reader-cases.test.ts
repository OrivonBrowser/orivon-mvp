import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import cases from './mark-reader-cases.json'
import { DARK_SURFACE, LIGHT_SURFACE, MAX_ICON_PATH, iconPathOf, isReadable, plainText, plateContrast } from '../mark-values.js'
import { drawsAs, reservedWordsIn } from '../reserved-words.js'

// The cases are shared with the Web3 Score provider's checker, which copies this file: both must answer alike, so a marks
// file that passes there is a file this reader uses whole. A change to an answer here is a change to that copy.
describe('the cases the provider checker also answers', () => {
  it('measures ink on the surfaces the cases name', () => {
    expect(LIGHT_SURFACE).toBe(cases.surfaces.light)
    expect(DARK_SURFACE).toBe(cases.surfaces.dark)
  })

  it('finds the reserved words each label holds', () => {
    expect(cases.labels.length).toBeGreaterThan(80)
    for (const [label, words] of cases.labels as [string, string[]][]) expect(reservedWordsIn(label), JSON.stringify(label)).toEqual(words)
  })

  it('reads each label as the whole of a word, or not', () => {
    expect(cases.drawsAs.length).toBeGreaterThan(20)
    for (const [label, word, whole] of cases.drawsAs as [string, string, boolean][]) expect(drawsAs(label, word), `${JSON.stringify(label)} as ${word}`).toBe(whole)
  })

  it('measures the contrast of each ink on its plate, at the tint each case names', () => {
    expect(cases.contrast.length).toBeGreaterThan(0)
    for (const { tone, ink, theme, ratio, ...rest } of cases.contrast as { tone: string, ink: string, theme: string, ratio: number, tint?: number }[]) {
      expect(plateContrast(tone, ink, theme === 'light' ? LIGHT_SURFACE : DARK_SURFACE, rest.tint), `${tone} ${ink} ${theme} ${String(rest.tint)}`).toBeCloseTo(ratio, 1)
    }
  })

  it('decides whether each ink reads, at rest and under the pointer', () => {
    expect(cases.readable.length).toBeGreaterThan(3)
    for (const { why, tone, ink, readable } of cases.readable) expect(isReadable(tone, ink), why).toBe(readable)
  })

  it('writes each icon path back as the cases name, bounded by what is written, and reads what it wrote unchanged', () => {
    expect(cases.icons.some(({ path }) => path.length === 1004)).toBe(true)
    for (const { why, path, written } of cases.icons) {
      expect(iconPathOf(path) ?? null, why).toBe(written)
      if (written !== null) {
        expect(written.length, why).toBeLessThanOrEqual(MAX_ICON_PATH)
        expect(iconPathOf(written), why).toBe(written)
      }
    }
  })

  it('accepts or refuses each text as plain text', () => {
    expect(cases.plainText.length).toBeGreaterThan(10)
    for (const { why, text, accepted } of cases.plainText) expect(plainText(text, 1, 40) ?? null, why).toBe(accepted)
  })
})

// The provider checker holds its copies of these files to the same hashes: the SHA-256 of each file's text with its import
// lines left out. A change to a file here fails this test until the hash is changed in the cases file and the checker copies both.
// The look-alike table is beside the name resolvers, which read it too; the rest is in this directory.
describe('the files the provider checker copies', () => {
  const sha = (file: string): string => {
    const folder = file.startsWith('confusables.') ? join(__dirname, '..', '..', 'protocols', 'resolution') : join(__dirname, '..')
    return createHash('sha256').update(readFileSync(join(folder, file), 'utf8').split('\n').filter((line) => !line.startsWith('import ')).join('\n')).digest('hex')
  }

  it('are the text the cases hold the hash of', () => {
    expect(Object.keys(cases.copies).sort()).toEqual(['confusables.LICENSE.txt', 'confusables.json', 'confusables.ts', 'mark-values.ts', 'reserved-words.ts'])
    for (const [file, hash] of Object.entries(cases.copies)) expect(sha(file), `${file} changed: copy it, with these cases, to the provider checker`).toBe(hash)
  })
})
