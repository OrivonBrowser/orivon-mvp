import { describe, expect, it, vi } from 'vitest'
import { MAX_WAITING, QuestionLine } from '../line.js'

function open (answers: Array<(yes: boolean) => void>) {
  return {
    ask: async (signal: AbortSignal) => await new Promise<boolean>((resolve) => { answers.push(resolve); signal.addEventListener('abort', () => { resolve(false) }) }),
    allow: vi.fn<() => void>(),
    refuse: vi.fn<() => void>()
  }
}
const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

describe('QuestionLine', () => {
  it('asks one at a time, and the next only once the first is answered', async () => {
    const answers: Array<(yes: boolean) => void> = []
    const line = new QuestionLine()
    const [first, second] = [open(answers), open(answers)]
    line.add(first)
    line.add(second)
    expect(answers).toHaveLength(1)
    answers[0]?.(true)
    await settle()
    expect(first.allow).toHaveBeenCalledOnce()
    expect(answers).toHaveLength(2)
  })

  it('refuses an open past the line', () => {
    const line = new QuestionLine()
    for (let i = 0; i <= MAX_WAITING; i++) line.add(open([]))
    const over = open([])
    expect(line.add(over)).toBeUndefined()
    expect(over.refuse).toHaveBeenCalledOnce()
  })

  it('refuses every waiting open when it ends', async () => {
    const line = new QuestionLine()
    const opens = [open([]), open([]), open([])]
    for (const each of opens) line.add(each)
    line.end()
    await settle()
    for (const each of opens) {
      expect(each.refuse).toHaveBeenCalledOnce()
      expect(each.allow).not.toHaveBeenCalled()
    }
  })

  it('drops one that closed itself without asking about it', async () => {
    const answers: Array<(yes: boolean) => void> = []
    const line = new QuestionLine()
    const second = open(answers)
    line.add(open(answers))
    line.add(second)?.()
    answers[0]?.(false)
    await settle()
    expect(answers).toHaveLength(1)
    expect(second.refuse).toHaveBeenCalledOnce()
  })
})
