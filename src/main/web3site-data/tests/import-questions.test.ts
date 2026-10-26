import { describe, expect, it } from 'vitest'
import { fileCountWords, folderReplaceQuestion, sizeWords } from '../import-questions.js'

describe('folderReplaceQuestion', () => {
  it('asks in the warning style, with Replace guarded and Cancel the way out', () => {
    const spec = folderReplaceQuestion('site.example', 'lounge-home', 214, 12_994_000)
    expect(spec).toMatchObject({
      kind: 'confirm',
      warning: true,
      title: 'Replace the files of site.example?',
      message: 'Its files are replaced by the 214 files (12 MB) in lounge-home.',
      buttons: ['Replace', 'Cancel'],
      cancelId: 1,
      guarded: [0]
    })
    expect(spec.detail).toBe('Its browser storage and permissions stay as they are. Browser storage from another app, such as a desktop app\'s own database, is not imported.')
  })

  it('says "1 file" for one', () => {
    expect(folderReplaceQuestion('a.example', 'x', 1, 5).message).toBe('Its files are replaced by the 1 file (5 bytes) in x.')
    expect(fileCountWords(0)).toBe('0 files')
  })
})

describe('sizeWords', () => {
  it.each([[0, '0 bytes'], [1023, '1023 bytes'], [1024, '1.0 KB'], [1536, '1.5 KB'], [10 * 1024, '10 KB'], [1024 * 1024 - 1, '1.0 MB'], [3 * 1024 ** 3, '3.0 GB']])('%d is %s', (bytes, words) => {
    expect(sizeWords(bytes)).toBe(words)
  })
})
