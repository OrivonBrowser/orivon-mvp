import { describe, expect, it } from 'vitest'
import type { ProblemNote } from '../problem-notes.js'
import { DETAIL_CHARS, detailText, LOG_AGAIN_MS, MAX_NOTES, ProblemNotes, problemLine, SUMMARY_CHARS } from '../problem-notes.js'

const T0 = Date.parse('2026-10-07T10:00:00Z')

function notes (): ProblemNotes {
  let counter = 0
  return new ProblemNotes(() => { counter += 1; return Uint8Array.from([counter, 0, 0, 0, 0, 0, 0, 0]) })
}

describe('noting a problem', () => {
  it('makes a note of the area, the words shown and the reason code, with a 16-hex id and both times', () => {
    const note = notes().note({ area: 'ipfs-node', summary: 'The IPFS node did not start.', code: 'exit-1' }, T0)
    expect(note).toEqual({ id: '0100000000000000', area: 'ipfs-node', summary: 'The IPFS node did not start.', code: 'exit-1', at: '2026-10-07T10:00:00Z', lastAt: '2026-10-07T10:00:00Z', count: 1 })
    expect(note?.id).toMatch(/^[0-9a-f]{16}$/)
  })

  it('leaves the code out when there is none', () => {
    expect(notes().note({ area: 'load', summary: 'The page did not load.' }, T0)).not.toHaveProperty('code')
  })

  it('keeps the id on a repeat of the same area and summary, and brings the time, the count and the code up to date', () => {
    const list = notes()
    const first = list.note({ area: 'light-client', summary: 'Could not check the files.', code: 'ERR_A' }, T0)
    const again = list.note({ area: 'light-client', summary: 'Could not check the files.', code: 'ERR_B' }, T0 + 90_000)
    expect(again).toEqual({ ...first, code: 'ERR_B', lastAt: '2026-10-07T10:01:30Z', count: 2 })
    expect(list.list()).toHaveLength(1)
  })

  it('keeps the earlier code when the repeat gives none, and takes a code the first did not have', () => {
    const list = notes()
    list.note({ area: 'update', summary: 'No check.', code: 'ERR_A' }, T0)
    expect(list.note({ area: 'update', summary: 'No check.' }, T0 + 1000)?.code).toBe('ERR_A')
    list.note({ area: 'load', summary: 'No load.' }, T0)
    expect(list.note({ area: 'load', summary: 'No load.', code: 'exit-2' }, T0 + 1000)?.code).toBe('exit-2')
  })

  it('tells a failure by its area and its words together', () => {
    const list = notes()
    const a = list.note({ area: 'load', summary: 'It failed.' }, T0)
    const b = list.note({ area: 'update', summary: 'It failed.' }, T0)
    const c = list.note({ area: 'load', summary: 'It failed differently.' }, T0)
    expect(new Set([a?.id, b?.id, c?.id]).size).toBe(3)
  })

  it('starts a new note, with a new id, for a failure whose note was pushed out', () => {
    const list = notes()
    const first = list.note({ area: 'load', summary: 'First.' }, T0)
    for (let index = 0; index < MAX_NOTES; index += 1) list.note({ area: 'load', summary: `Other ${index}.` }, T0 + 1000 + index)
    const back = list.note({ area: 'load', summary: 'First.' }, T0 + 60_000)
    expect(back?.count).toBe(1)
    expect(back?.id).not.toBe(first?.id)
  })
})

describe('what is accepted', () => {
  it('takes an area of lowercase letters, digits and hyphens, 1 to 32 of them, and refuses another without a note', () => {
    const list = notes()
    const longest = `${'a-1'.repeat(10)}ab`
    expect(longest).toHaveLength(32)
    expect(list.note({ area: 'a', summary: 'x' }, T0)).toBeDefined()
    expect(list.note({ area: longest, summary: 'x' }, T0)).toBeDefined()
    for (const area of ['', 'Light', 'light client', 'light_client', 'x'.repeat(33), 'é']) expect(list.note({ area, summary: 'x' }, T0), area).toBeUndefined()
    expect(list.list().map((note) => note.area)).toEqual(['a-1a-1a-1a-1a-1a-1a-1a-1a-1a-1ab', 'a'])
  })

  it('refuses a summary with no words in it', () => {
    expect(notes().note({ area: 'load', summary: '  \n ' }, T0)).toBeUndefined()
  })

  it('cuts the summary to 200 characters and puts it on one line', () => {
    const note = notes().note({ area: 'load', summary: `${'a'.repeat(150)}\n   ${'b'.repeat(150)}` }, T0)
    expect(note?.summary).toHaveLength(SUMMARY_CHARS)
    expect(note?.summary).toBe(`${'a'.repeat(150)} ${'b'.repeat(49)}`)
  })

  it('replaces an address in the summary, so a note never carries one', () => {
    const note = notes().note({ area: 'load', summary: 'Could not open https://example.org/a?b=1 or ipfs://bafyabc/x.' }, T0)
    expect(note?.summary).toBe('Could not open [address] or [address]')
  })

  it('takes a code of letters, digits and _ . : - up to 64, and leaves out one that does not fit', () => {
    const list = notes()
    expect(list.note({ area: 'load', summary: '1', code: 'ERR_NAME_NOT_RESOLVED' }, T0)?.code).toBe('ERR_NAME_NOT_RESOLVED')
    expect(list.note({ area: 'load', summary: '2', code: 'a:b.c-d_E9' }, T0)?.code).toBe('a:b.c-d_E9')
    for (const code of ['', 'has space', 'a/b', 'x'.repeat(65), 'line\nbreak']) expect(list.note({ area: 'load', summary: `bad ${code.length}`, code }, T0), code).not.toHaveProperty('code')
  })

  it('never holds the detail', () => {
    const note = notes().note({ area: 'load', summary: 'It failed.', detail: 'Error: secret thing at /home/ann/x' }, T0)
    expect(JSON.stringify(note)).not.toContain('secret thing')
    expect(Object.keys(note ?? {})).toEqual(['id', 'area', 'summary', 'at', 'lastAt', 'count'])
  })
})

describe('the list', () => {
  it('is newest first by the last time noted, a repeat bringing a note to the front', () => {
    const list = notes()
    list.note({ area: 'load', summary: 'one' }, T0)
    list.note({ area: 'load', summary: 'two' }, T0 + 1000)
    list.note({ area: 'load', summary: 'three' }, T0 + 2000)
    expect(list.list().map((note) => note.summary)).toEqual(['three', 'two', 'one'])
    list.note({ area: 'load', summary: 'one' }, T0 + 3000)
    expect(list.list().map((note) => note.summary)).toEqual(['one', 'three', 'two'])
  })

  it('keeps the newest 30, and the order of notes made in the same second', () => {
    const list = notes()
    for (let index = 0; index < 40; index += 1) list.note({ area: 'load', summary: `n${index}` }, T0)
    const kept = list.list().map((note) => note.summary)
    expect(kept).toHaveLength(MAX_NOTES)
    expect(kept[0]).toBe('n39')
    expect(kept.at(-1)).toBe('n10')
  })

  it('gives the list as a copy', () => {
    const list = notes()
    list.note({ area: 'load', summary: 'one' }, T0)
    list.list().pop()
    expect(list.list()).toHaveLength(1)
  })
})

describe('when a log line is due', () => {
  it('is due for a new note, and again only once a minute has passed since the last line was written', () => {
    const list = notes()
    const note = list.note({ area: 'load', summary: 'It failed.' }, T0)
    const id = note?.id as string
    expect(list.logDue(id, T0)).toBe(true)
    list.logged(id, T0, 'first line')
    list.note({ area: 'load', summary: 'It failed.' }, T0 + 30_000)
    expect(list.logDue(id, T0 + 30_000)).toBe(false)
    expect(list.logDue(id, T0 + LOG_AGAIN_MS - 1)).toBe(false)
    expect(list.logDue(id, T0 + LOG_AGAIN_MS)).toBe(true)
  })

  it('counts a minute from the last line written, not from the last repeat', () => {
    const list = notes()
    const id = list.note({ area: 'load', summary: 'x' }, T0)?.id as string
    list.logged(id, T0, 'a')
    for (let at = 10_000; at < LOG_AGAIN_MS; at += 10_000) list.note({ area: 'load', summary: 'x' }, T0 + at)
    expect(list.logDue(id, T0 + LOG_AGAIN_MS)).toBe(true)
  })

  it('remembers the line written last, and forgets it with the note', () => {
    const list = notes()
    const id = list.note({ area: 'load', summary: 'first' }, T0)?.id as string
    expect(list.lineOf(id)).toBeUndefined()
    list.logged(id, T0, 'one')
    list.logged(id, T0 + LOG_AGAIN_MS, 'two')
    expect(list.lineOf(id)).toBe('two')
    for (let index = 0; index < MAX_NOTES; index += 1) list.note({ area: 'load', summary: `other ${index}` }, T0 + 1000)
    expect(list.lineOf(id)).toBeUndefined()
    expect(list.logDue(id, T0)).toBe(true)
  })

  it('writes no line for a note that is not held', () => {
    const list = notes()
    list.logged('ffffffffffffffff', T0, 'stray')
    expect(list.lineOf('ffffffffffffffff')).toBeUndefined()
  })
})

describe('the log line', () => {
  const note = notes().note({ area: 'ipfs-node', summary: 'The IPFS node did not start.', code: 'exit-1' }, T0) as ProblemNote

  it('names the id, the area and the words shown, then the code and the detail when there are some', () => {
    expect(problemLine(note)).toBe('[problem 0100000000000000] ipfs-node: The IPFS node did not start. (exit-1)')
    expect(problemLine(note, 'spawn failed')).toBe('[problem 0100000000000000] ipfs-node: The IPFS node did not start. (exit-1) -- spawn failed')
    const bare = notes().note({ area: 'load', summary: 'It failed.' }, T0) as ProblemNote
    expect(problemLine(bare)).toBe('[problem 0100000000000000] load: It failed.')
    expect(problemLine(bare, '  \n ')).toBe('[problem 0100000000000000] load: It failed.')
  })

  it('is one line however many the detail has', () => {
    expect(problemLine(note, 'Error: boom\n    at a (x.js:1:1)\n    at b (y.js:2:2)')).not.toContain('\n')
  })
})

describe('the detail', () => {
  it('keeps the message and the first five frames of a stack, on one line', () => {
    const stack = ['Error: boom', ...Array.from({ length: 9 }, (_, index) => `    at frame${index} (/x/y.js:${index}:1)`)].join('\n')
    expect(detailText(stack)).toBe(['Error: boom', ...Array.from({ length: 5 }, (_, index) => `at frame${index} (/x/y.js:${index}:1)`)].join(' | '))
  })

  it('is cut to a few hundred characters', () => {
    expect(detailText('x'.repeat(5000))).toHaveLength(DETAIL_CHARS)
  })

  it('reads Windows line endings and skips blank lines', () => {
    expect(detailText('one\r\n\r\n  two  \r\n')).toBe('one | two')
  })
})
