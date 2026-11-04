import { afterEach, describe, expect, it } from 'vitest'
import { BoundedNotes, failureDetail, noteProblem, problemReportPath, REMEMBERED_NOTES, setProblemNoter, sheetWords } from '../problem-hook.js'

afterEach(() => { setProblemNoter(() => undefined) })

describe('noting a problem before diagnostics has started, or in a unit test', () => {
  it('does nothing and has no id', () => {
    expect(noteProblem({ area: 'load', summary: 'It failed.' })).toBeUndefined()
  })
})

describe('noting a problem once diagnostics runs', () => {
  it('hands the problem on and returns the id of its note', () => {
    const seen: unknown[] = []
    setProblemNoter((problem) => { seen.push(problem); return '0123456789abcdef' })
    expect(noteProblem({ area: 'ipfs-node', summary: 'It did not start.', code: 'exit-1', detail: 'spawn' })).toBe('0123456789abcdef')
    expect(seen).toEqual([{ area: 'ipfs-node', summary: 'It did not start.', code: 'exit-1', detail: 'spawn' }])
  })

  it('never throws into the failure card that asked', () => {
    setProblemNoter(() => { throw new Error('disk full') })
    expect(noteProblem({ area: 'load', summary: 'It failed.' })).toBeUndefined()
  })
})

describe('problemReportPath', () => {
  it('opens the report at the note, or the plain form when there is none', () => {
    expect(problemReportPath('0123456789abcdef')).toBe('/problem/0123456789abcdef')
    expect(problemReportPath(undefined)).toBe('/')
  })
})

describe('sheetWords', () => {
  it('joins the title and the body when both fit in a summary, and keeps the title when they do not', () => {
    expect(sheetWords('This page couldn\'t be loaded', 'Trying again may help.')).toBe('This page couldn\'t be loaded: Trying again may help.')
    expect(sheetWords('Title', 'b'.repeat(200))).toBe('Title')
    expect(sheetWords('T', 'b'.repeat(197)).length).toBe(200)
  })
})

describe('failureDetail', () => {
  it('is the stack of an error, the text of anything else, and nothing for no failure', () => {
    const error = new Error('render')
    expect(failureDetail(error)).toBe(error.stack)
    expect(failureDetail(new Error('no stack', { cause: 1 }))).toContain('no stack')
    expect(failureDetail('the page had crashed')).toBe('the page had crashed')
    expect(failureDetail(undefined)).toBeUndefined()
  })
})

describe('BoundedNotes', () => {
  it('notes a failure once, tries one that was not noted again, and forgets the oldest past its bound', () => {
    const notes = new BoundedNotes()
    let made = 0
    const note = (): string => String(++made).padStart(16, '0')
    expect(notes.once('a', note)).toBe('0000000000000001')
    expect(notes.once('a', note)).toBe('0000000000000001')
    expect(notes.once('b', () => undefined)).toBeUndefined()
    expect(notes.once('b', note)).toBe('0000000000000002')
    for (let key = 0; key < REMEMBERED_NOTES; key++) notes.once(`k${String(key)}`, note)
    expect(notes.once('a', note)).not.toBe('0000000000000001')
  })
})
