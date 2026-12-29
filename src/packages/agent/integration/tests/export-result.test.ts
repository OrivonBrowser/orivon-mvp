import { describe, expect, it } from 'vitest'
import { EXPORT_OUTCOMES, exportWords, parseExportResult } from '../export-result.js'

describe('how a save as a folder ended', () => {
  it('is one of four outcomes', () => {
    expect([...EXPORT_OUTCOMES]).toEqual(['saved', 'cancelled', 'refused', 'failed'])
  })

  it('is read from what the bridge returned, and from nothing else', () => {
    expect(parseExportResult({ outcome: 'saved', files: 3 })).toEqual({ outcome: 'saved', files: 3 })
    expect(parseExportResult({ outcome: 'cancelled', extra: 1 })).toEqual({ outcome: 'cancelled' })
    expect(parseExportResult({ outcome: 'refused', words: 'No.', path: '/etc' })).toEqual({ outcome: 'refused', words: 'No.' })
    expect(parseExportResult({ outcome: 'failed', words: 'Stopped.' })).toEqual({ outcome: 'failed', words: 'Stopped.' })
    for (const value of [null, undefined, 'saved', 3, [], {}, { outcome: 'other' }, { outcome: 'saved' }, { outcome: 'saved', files: -1 }, { outcome: 'saved', files: 1.5 }, { outcome: 'saved', files: '3' },
      { outcome: 'refused' }, { outcome: 'failed', words: 7 }, { outcome: 'refused', words: 'x'.repeat(401) }]) expect(parseExportResult(value), JSON.stringify(value)).toBeNull()
  })

  it('is told to the person in words, and a result that cannot be read says nothing was written', () => {
    expect(exportWords({ outcome: 'saved', files: 1 })).toBe('Saved 1 file to the folder you chose.')
    expect(exportWords({ outcome: 'saved', files: 3 })).toBe('Saved 3 files to the folder you chose.')
    expect(exportWords({ outcome: 'cancelled' })).toBe('No folder was chosen, so nothing was saved.')
    expect(exportWords({ outcome: 'refused', words: 'That folder already holds a.txt.' })).toBe('That folder already holds a.txt.')
    expect(exportWords({ outcome: 'failed', words: 'Stopped.' })).toBe('Stopped.')
    expect(exportWords(null)).toBe('The folder could not be saved. Nothing was written.')
  })
})
