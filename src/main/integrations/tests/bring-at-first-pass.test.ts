import { describe, expect, it, vi } from 'vitest'
import { afterFirstPass } from '../bring-at-first-pass.js'

const later = (): { promise: Promise<void>, resolve: () => void } => {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const turn = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('what is brought into the registry after the first pass', () => {
  it('runs once the stores are read and the pass has ended, never before', async () => {
    const [read, pass] = [later(), later()]
    const step = vi.fn()
    const done = afterFirstPass(read.promise, pass.promise, step)
    pass.resolve()
    await turn()
    expect(step).not.toHaveBeenCalled()
    read.resolve()
    await done
    expect(step).toHaveBeenCalledOnce()
  })

  it('waits for a pass that has not ended, and runs after one that failed', async () => {
    const pass = later()
    const step = vi.fn()
    const done = afterFirstPass(Promise.resolve(), pass.promise, step)
    await turn()
    expect(step).not.toHaveBeenCalled()
    pass.resolve()
    await done
    const after = vi.fn()
    await afterFirstPass(Promise.resolve(), Promise.reject(new Error('broke')), after)
    expect(after).toHaveBeenCalledOnce()
  })

  it('says a step that failed and never rejects', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await afterFirstPass(Promise.resolve(), undefined, () => { throw new Error('boom') })
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})
