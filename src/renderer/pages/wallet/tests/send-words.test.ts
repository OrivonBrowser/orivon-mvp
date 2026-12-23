import { describe, expect, it } from 'vitest'
import { answererWords, proofWords, thousands } from '../views/send-words.js'
import type { AnswerFace } from '../views/send-words.js'

const answer = (over: Partial<AnswerFace> = {}): AnswerFace => ({ text: 'alice.eth', by: 'fixture', proven: false, kind: 'name', ...over })

describe('thousands', () => {
  it.each([[7, '7'], [999, '999'], [1000, '1,000'], [21345678, '21,345,678'], [1234567890, '1,234,567,890'], [0, '0']])('writes %d as %s, whatever the language of the computer', (block, words) => {
    expect(thousands(block)).toBe(words)
  })
})

describe('what the card says of who answered and whether it is proven', () => {
  it('says a proven answer is the answerer\'s word that it checked the chain, at a block written in groups of three', () => {
    expect(proofWords(answer({ proven: true, block: 21345678, by: "Orivon's ENS resolver" }))).toBe("Proven: Orivon's ENS resolver says it checked this against the chain, block 21,345,678.")
    expect(proofWords(answer({ proven: true, block: 7, by: 'Fixture names' }))).toBe('Proven: Fixture names says it checked this against the chain, block 7.')
    expect(proofWords(answer({ proven: true, by: 'Fixture names' }))).toBe('Proven: Fixture names says it checked this against the chain.')
  })

  it('says an answer that is not proven is the word of whoever answered, and that Orivon cannot check it', () => {
    const words = proofWords(answer({ by: 'Fixture names' }))
    expect(words).toBe('Not proven. Fixture names answered, and Orivon cannot check its answer.')
    expect(words).not.toMatch(/Proven:/)
  })

  it('never calls an answer proven unless main said so, whatever the block', () => {
    expect(proofWords(answer({ block: 5, proven: false }))).toMatch(/^Not proven\./)
  })

  it('has no proof line for an address the person typed: no one answered it', () => {
    expect(proofWords(answer({ kind: 'typed' }))).toBeNull()
  })

  it('names who answered, in the answerer\'s own name', () => {
    expect(answererWords(answer({ by: 'Fixture names' }))).toBe('Fixture names')
    expect(answererWords(answer({ kind: 'typed' }))).toBeNull()
  })

  it('spells a character that draws as blank in the name of an answerer', () => {
    expect(proofWords(answer({ by: 'Fix\u200bture' }))).toContain('Fix\\u{200b}ture')
    expect(answererWords(answer({ by: 'Fix\u202eture' }))).toBe('Fix\\u{202e}ture')
  })
})
