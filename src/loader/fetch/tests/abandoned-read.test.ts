// A wait given up before it began still takes what it was handed: vitest fails a run for a rejection nobody takes, as
// the browser's process ends for one.

import { describe, expect, it } from 'vitest'
import { unlessAborted } from '../../../protocols/resolution/timing.js'

const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 20) }) }

describe('a wait whose signal has already aborted', () => {
  it('unlessAborted refuses and takes the rejection of what it was handed', async () => {
    const gone = AbortSignal.abort()
    await expect(unlessAborted(Promise.reject(new Error('torn down')), gone)).rejects.toMatchObject({ name: 'AbortError' })
    await settle()
  })
})
