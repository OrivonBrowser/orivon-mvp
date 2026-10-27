import { describe, expect, it } from 'vitest'
import { archiveReplaceQuestion, fileCountWords, folderReplaceQuestion, importChoiceQuestion, permissionsQuestion, sizeWords } from '../import-questions.js'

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

describe('importChoiceQuestion', () => {
  it('offers the export file, the folder and a way out, saying what each brings', () => {
    const spec = importChoiceQuestion('site.example')
    expect(spec).toMatchObject({ title: 'Import into site.example', message: 'What do you want to import?', buttons: ['Export file...', 'Folder...', 'Cancel'], cancelId: 2 })
    expect(spec.detail).toBe('An export made by Orivon brings back its files, browser storage and permissions. A folder replaces only its files, such as the data folder of the site\'s desktop app; browser storage from another app is not imported.')
  })
})

describe('archiveReplaceQuestion', () => {
  const archive = { fileName: 'site-2026-10-26.orivon-site.zip', files: 214, fileBytes: 12_994_000, storage: { cookies: 3, databases: 1, localStorageItems: 40 }, exportedAt: '2026-10-26T12:00:00Z' }

  it('warns, and says what the export holds: file name, files, storage and date', () => {
    const spec = archiveReplaceQuestion('site.example', archive)
    expect(spec).toMatchObject({ warning: true, title: 'Replace what site.example keeps?', message: 'Its files and browser storage are replaced by the ones in this export. What it keeps now is lost.', buttons: ['Replace', 'Cancel'], cancelId: 1, guarded: [0] })
    expect(spec.detail).toBe('site-2026-10-26.orivon-site.zip\nFiles: 214 (12 MB)\nBrowser storage: 3 cookies, 1 database, 40 items\nExported 26 October 2026')
  })

  it('says when the export has no storage, and leaves out a date that is not one', () => {
    const spec = archiveReplaceQuestion('site.example', { ...archive, storage: null, exportedAt: 'yesterday' })
    expect(spec.detail).toBe('site-2026-10-26.orivon-site.zip\nFiles: 214 (12 MB)\nBrowser storage: not in this export')
  })
})

describe('permissionsQuestion', () => {
  const rows = [{ capability: 'fs', message: 'Keep files', warning: false }, { capability: 'net.connect', message: 'Connect to a.example', warning: true }]

  it('has one switch per row, on, and is in the warning style when a row warns', () => {
    const spec = permissionsQuestion('site.example', { rows, notOffered: 0, linkSchemes: [] })
    expect(spec).toMatchObject({ kind: 'consent', warning: true, title: 'site.example', message: 'Give site.example what it had?', buttons: ['Give', 'Not now'], cancelId: 1 })
    expect(spec.choices).toEqual([
      { id: 'fs', icon: 'fs', message: 'Keep files', warning: false, on: true },
      { id: 'net.connect', icon: 'net.connect', message: 'Connect to a.example', warning: true, on: true }
    ])
    expect(spec.detail).toBeUndefined()
    expect(permissionsQuestion('site.example', { rows: rows.slice(0, 1), notOffered: 0, linkSchemes: [] }).warning).toBe(false)
  })

  it('says what is not offered and what is not restored', () => {
    const spec = permissionsQuestion('site.example', { rows, notOffered: 2, linkSchemes: ['magnet', 'ipfs'] })
    expect(spec.detail).toBe('Not offered: 2 permissions this version does not ask for.\nNot restored: the kinds of link it opened (magnet, ipfs); it asks again when it needs them.')
  })
})
