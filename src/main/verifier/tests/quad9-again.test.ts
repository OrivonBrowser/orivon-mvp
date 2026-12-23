import { describe, expect, it } from 'vitest'
import { NotAnswered, QUAD9_TRIES, askingAgain } from './quad9-again.js'

/** Fails with each of `failures` in turn, then answers. */
function resolver (failures: Error[]): { ask: () => Promise<string>, asked: () => number } {
  let asked = 0
  return { ask: async () => { const failure = failures[asked++]; if (failure !== undefined) throw failure; return 'answer' }, asked: () => asked }
}

describe('asking Quad9 again', () => {
  it('takes the answer that comes after an unanswered question', async () => {
    const quad9 = resolver([new NotAnswered('Quad9 answered HTTP 502')])
    await expect(askingAgain(quad9.ask, 'a.example', 0)).resolves.toBe('answer')
    expect(quad9.asked()).toBe(2)
  })

  it('says Quad9 did not answer only after every try', async () => {
    const quad9 = resolver(Array.from({ length: QUAD9_TRIES }, () => new NotAnswered('timed out')))
    await expect(askingAgain(quad9.ask, 'a.example', 0)).rejects.toThrow('Quad9 did not answer about a.example')
    expect(quad9.asked()).toBe(QUAD9_TRIES)
  })

  it('fails at once on any other failure', async () => {
    const quad9 = resolver([new Error('Quad9 answered HTTP 400')])
    await expect(askingAgain(quad9.ask, 'a.example', 0)).rejects.toThrow('400')
    expect(quad9.asked()).toBe(1)
  })
})
