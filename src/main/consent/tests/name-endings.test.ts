import { describe, expect, it } from 'vitest'
import { ALONE_ENDINGS_NOTE, ENDINGS_NOTE, endingsWords } from '../name-endings.js'

describe('endingsWords', () => {
  it('writes the endings a resolver serves as the person reads them in a list', () => {
    expect(endingsWords(['.alt'])).toBe('.alt')
    expect(endingsWords(['.alt', '.sol'])).toBe('.alt and .sol')
    expect(endingsWords(['.alt', '.sol', '.eth'])).toBe('.alt, .sol and .eth')
  })

  it('writes no endings as every ending, and "*" last as every other ending', () => {
    expect(endingsWords(undefined)).toBe('every ending')
    expect(endingsWords([])).toBe('every ending')
    expect(endingsWords(['*'])).toBe('every other ending')
    expect(endingsWords(['*', '.alt'])).toBe('.alt and every other ending')
  })

  it('counts the endings it does not list, so a long declaration cannot push the rest of a question off the panel', () => {
    const many = Array.from({ length: 10 }, (_, index) => `.name${String(index)}`)
    expect(endingsWords(many)).toBe('.name0, .name1, .name2, .name3, .name4, .name5 and 4 more endings')
    expect(endingsWords([...many, '*'])).toBe('.name0, .name1, .name2, .name3, .name4, .name5, 4 more endings and every other ending')
  })

  it('says one more ending in the singular', () => {
    const seven = Array.from({ length: 7 }, (_, index) => `.name${String(index)}`)
    expect(endingsWords(seven)).toBe('.name0, .name1, .name2, .name3, .name4, .name5 and 1 more ending')
  })

  it('has one note that says a name\'s ending picks its answerer', () => {
    expect(ENDINGS_NOTE).toBe("A name's ending picks who answers it, and a name system added later answers its own endings.")
  })

  it('has a note for a function that only the first resolver of an ending answers, which says so even when it is down', () => {
    expect(ALONE_ENDINGS_NOTE).toBe("A name's ending picks who answers it, and only the first resolver of an ending answers, even when it is down.")
  })
})
