import { describe, expect, it } from 'vitest'
import { forgetUncheckedAnswers, noteUncheckedAnswer, takeUncheckedAnswer } from '../unchecked-answers.js'

describe('which origins an unchecked mount answered a page of', () => {
  it('reports an answer once, whichever way the origin is spelled, and then none until another', () => {
    expect(takeUncheckedAnswer('https://noted.eth')).toBe(false)
    noteUncheckedAnswer('https://Noted.ETH:443')
    expect(takeUncheckedAnswer('https://noted.eth')).toBe(true)
    expect(takeUncheckedAnswer('https://noted.eth')).toBe(false)
  })

  it('keeps each origin apart, and puts an answer back as it was noted', () => {
    noteUncheckedAnswer('https://one.eth')
    expect(takeUncheckedAnswer('https://two.eth')).toBe(false)
    expect(takeUncheckedAnswer('https://one.eth')).toBe(true)
    noteUncheckedAnswer('https://one.eth')
    expect(takeUncheckedAnswer('https://one.eth')).toBe(true)
  })

  it('forgets the answers of an origin that is no longer served, and notes nothing for what is no origin', () => {
    noteUncheckedAnswer('https://gone.eth')
    forgetUncheckedAnswers('https://gone.eth')
    expect(takeUncheckedAnswer('https://gone.eth')).toBe(false)
    noteUncheckedAnswer('not an origin')
    expect(takeUncheckedAnswer('not an origin')).toBe(false)
  })
})
