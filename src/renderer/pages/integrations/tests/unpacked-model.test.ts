import { describe, expect, it } from 'vitest'
import { answerWords, canReport, detailOf, lastWords, readUnpackedList, titleOf } from '../unpacked-model.js'
import type { UnpackedFolder } from '../unpacked-model.js'
import { stateWords } from '../unpacked-words.js'

const FOLDER: UnpackedFolder = {
  origin: 'https://site-0a1b2c3d.unpacked.invalid',
  path: '/work/site',
  basename: 'site',
  host: 'site-0a1b2c3d.unpacked.invalid',
  bundleHash: 'sha256:abc',
  declarations: [{ id: 'node', providerId: 'integration:abc#node' }],
  state: { kind: 'loaded', count: 1 }
}

describe('readUnpackedList', () => {
  it('reads the list main answers, folders and all', () => {
    expect(readUnpackedList({ on: true, folders: [FOLDER] })).toEqual({ on: true, folders: [FOLDER] })
    expect(readUnpackedList({ on: false, folders: [] })).toEqual({ on: false, folders: [] })
  })

  it('reads the folder of a refused first add, which has no files hashed and no declaration', () => {
    const { bundleHash: _hash, ...unhashed } = FOLDER
    const refused = { ...unhashed, declarations: [], state: { kind: 'refused', words: 'Orivon cannot load this folder: the files hold no /.well-known/orivon.json.' } }
    expect(readUnpackedList({ on: true, folders: [refused] })).toEqual({ on: true, folders: [refused] })
    expect(readUnpackedList({ on: true, folders: [{ ...refused, bundleHash: 3 }] })).toBeUndefined()
  })

  it.each([
    [undefined],
    [null],
    ['list'],
    [{ kind: 'unavailable', words: 'Unpacked integrations are off' }],
    [{ on: 'yes', folders: [] }],
    [{ on: true }],
    [{ on: true, folders: [{ ...FOLDER, host: 3 }] }],
    [{ on: true, folders: [{ ...FOLDER, state: null }] }],
    [{ on: true, folders: [FOLDER, 'folder'] }]
  ])('is no list for %j', (answer) => {
    expect(readUnpackedList(answer)).toBeUndefined()
  })
})

describe('what a card says of its state', () => {
  it('counts what loaded, in the singular and the plural', () => {
    expect(stateWords({ kind: 'loaded', count: 1 })).toBe('Loaded 1 integration')
    expect(stateWords({ kind: 'loaded', count: 3 })).toBe('Loaded 3 integrations')
  })

  it('says the folder changed, or is gone, or why the try was refused', () => {
    expect(stateWords({ kind: 'changed' })).toBe('Changed since the last load')
    expect(stateWords({ kind: 'not-found' })).toBe('Folder not found')
    expect(stateWords({ kind: 'refused', words: 'Orivon cannot read this folder.', detail: 'no manifest' })).toBe('Orivon cannot read this folder.')
  })

  it('keeps the detail of a refusal apart from its words, and has none for another state', () => {
    expect(detailOf({ ...FOLDER, state: { kind: 'refused', words: 'No.', detail: 'index.html is missing' } })).toBe('index.html is missing')
    expect(detailOf(FOLDER)).toBeUndefined()
  })
})

describe('the last try of a folder', () => {
  it('has words of its own only when the folder is as loaded: the files were as loaded, the person kept what ran, or a reload added, updated or removed entries', () => {
    expect(lastWords({ ...FOLDER, lastOutcome: { kind: 'unchanged', words: 'Nothing changed since the last load.' } })).toBe('Nothing changed since the last load.')
    expect(lastWords({ ...FOLDER, lastOutcome: { kind: 'cancelled', words: 'You kept what ran.' } })).toBe('You kept what ran.')
    expect(lastWords({ ...FOLDER, lastOutcome: { kind: 'loaded', words: 'Loaded.' } })).toBeUndefined()
    expect(lastWords({ ...FOLDER, lastOutcome: { kind: 'loaded', words: 'Loaded 3 integrations. Added A and B.', changes: 'Added A and B.' } })).toBe('Added A and B.')
    expect(lastWords({ ...FOLDER, lastOutcome: { kind: 'refused', words: 'No.' } })).toBeUndefined()
    expect(lastWords(FOLDER)).toBeUndefined()
  })

  it('leaves the line to the folder\'s state when the folder changed, is gone or was refused, so one card never says both', () => {
    const unchanged = { kind: 'unchanged', words: 'Nothing changed since the last load' } as const
    for (const state of [{ kind: 'changed' }, { kind: 'not-found' }, { kind: 'refused', words: 'No.' }] as const) {
      expect(lastWords({ ...FOLDER, state, lastOutcome: unchanged }), state.kind).toBeUndefined()
      expect(lastWords({ ...FOLDER, state, lastOutcome: { kind: 'cancelled', words: 'You kept what ran.' } }), state.kind).toBeUndefined()
    }
  })

  it('can be reported once a refused try left a note, and not before', () => {
    expect(canReport({ ...FOLDER, lastOutcome: { kind: 'refused', words: 'No.', problem: 'p-1' } })).toBe(true)
    expect(canReport({ ...FOLDER, lastOutcome: { kind: 'refused', words: 'No.' } })).toBe(false)
    expect(canReport(FOLDER)).toBe(false)
  })
})

describe('answerWords', () => {
  it('is null for an answer that did what was asked', () => {
    expect(answerWords({ kind: 'ok' })).toBeNull()
    expect(answerWords({ ok: true })).toBeNull()
    expect(answerWords({ kind: 'loaded', bundleHash: 'sha256:abc' })).toBeNull()
  })

  it('says what a switch that is off answers', () => {
    expect(answerWords({ kind: 'unavailable', words: 'Unpacked integrations are off' })).toBe('Unpacked integrations are off')
  })

  it('joins the words of a refusal to its detail when it has one', () => {
    expect(answerWords({ kind: 'refused', words: 'Orivon cannot read this folder:', detail: 'the manifest lists index.html.' })).toBe('Orivon cannot read this folder: the manifest lists index.html.')
    expect(answerWords({ kind: 'refused', words: 'Orivon cannot read this folder.' })).toBe('Orivon cannot read this folder.')
  })

  it('words a failed request as the page words every refusal, and an empty answer as an invalid request', () => {
    expect(answerWords({ ok: false, reason: 'private-session' })).toBe('Integrations are added, removed and allowed in a normal window.')
    expect(answerWords({ ok: false })).toBe('That could not be done.')
    expect(answerWords(undefined)).not.toBeNull()
    expect(answerWords(null)).not.toBeNull()
  })
})

describe('what a card is titled', () => {
  it('is the name the folder\'s integration has, which every SDK project\'s folder does not tell apart', () => {
    expect(titleOf({ ...FOLDER, declarations: [{ id: 'node', name: 'Chain node' }] })).toBe('Chain node')
  })

  it('lists the names of several integrations once each, in the order the folder loaded them', () => {
    expect(titleOf({ ...FOLDER, declarations: [{ id: 'a', name: 'Beta' }, { id: 'b', name: 'Alpha' }, { id: 'c', name: 'Beta' }] })).toBe('Beta, Alpha')
  })

  it('falls back to the folder\'s own name for a folder that loaded nothing, or whose answer carries no name', () => {
    expect(titleOf({ ...FOLDER, declarations: [] })).toBe('site')
    expect(titleOf({ ...FOLDER, declarations: [{ id: 'node' }, { id: 'other', name: '' }] })).toBe('site')
  })
})
