import { describe, expect, it } from 'vitest'
import { loadWithin } from '../load-within.js'

const never = async (): Promise<void> => { await new Promise<never>(() => {}) }

describe('the load of a hidden document', () => {
  it('is waited for when it finishes in time', async () => {
    await expect(loadWithin(async () => {}, undefined, 20)).resolves.toBeUndefined()
  })

  it('is given up after the bound, or as soon as nobody waits for it', async () => {
    await expect(loadWithin(never, undefined, 10)).rejects.toThrow('did not load')
    const stop = new AbortController()
    const waiting = loadWithin(never, stop.signal, 5_000)
    stop.abort()
    await expect(waiting).rejects.toThrow('stopped')
    await expect(loadWithin(never, stop.signal, 5_000)).rejects.toThrow()
  })
})
