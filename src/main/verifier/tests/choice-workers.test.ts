import { describe, expect, it, vi } from 'vitest'
import { createChoiceWorkers } from '../choice-workers.js'
import type { StorageClearer } from '../choice-workers.js'

const ORIGIN = 'https://evil.eth'
const APP = 'https://app.eth'

/** A session whose every clear ends only when the test lets that one go. */
function gated (): { session: StorageClearer, calls: Array<{ origin: string, storages: string[] }>, release: (call: number) => void } {
  const calls: Array<{ origin: string, storages: string[] }> = []
  const releases: Array<() => void> = []
  const session: StorageClearer = {
    clearStorageData: async (options) => {
      calls.push(options)
      await new Promise<void>((resolve) => { releases.push(resolve) })
    }
  }
  return { session, calls, release: (call) => { releases[call]?.() } }
}

describe('taking a site\'s service workers off when its source changes', () => {
  it('clears the workers and their caches of that origin alone, in every session', async () => {
    const first = vi.fn(async () => {})
    const second = vi.fn(async () => {})
    const workers = createChoiceWorkers(() => [{ clearStorageData: first }, { clearStorageData: second }])
    workers.drop(ORIGIN)
    await workers.settled(ORIGIN)
    for (const clear of [first, second]) {
      expect(clear).toHaveBeenCalledOnce()
      expect(clear).toHaveBeenCalledWith({ origin: ORIGIN, storages: ['serviceworkers', 'cachestorage'] })
    }
  })

  it('leaves the workers of an origin it is told are an app\'s, and still takes any other origin\'s off', async () => {
    const clear = vi.fn(async () => {})
    const workers = createChoiceWorkers(() => [{ clearStorageData: clear }], (origin) => origin === APP)
    workers.drop(APP)
    await workers.settled(APP)
    expect(clear).not.toHaveBeenCalled()
    workers.drop(ORIGIN)
    await workers.settled(ORIGIN)
    expect(clear).toHaveBeenCalledOnce()
    expect(clear).toHaveBeenCalledWith({ origin: ORIGIN, storages: ['serviceworkers', 'cachestorage'] })
  })

  describe('an origin whose workers are an allowed app\'s, once a mount nothing checked has answered its page', () => {
    /** The notes of the loader, as the subsystem hands them in. */
    function answers (...noted: string[]): { take: (origin: string) => boolean, restore: (origin: string) => void, has: (origin: string) => boolean } {
      const held = new Set(noted)
      return { take: (origin) => held.delete(origin), restore: (origin) => { held.add(origin) }, has: (origin) => held.has(origin) }
    }

    it('takes the workers and their caches off at the next change of source, and keeps them at the one after', async () => {
      const clear = vi.fn(async () => {})
      const unchecked = answers(APP)
      const workers = createChoiceWorkers(() => [{ clearStorageData: clear }], (origin) => origin === APP, unchecked)
      workers.drop(APP)
      await workers.settled(APP)
      expect(clear).toHaveBeenCalledOnce()
      expect(clear).toHaveBeenCalledWith({ origin: APP, storages: ['serviceworkers', 'cachestorage'] })
      workers.drop(APP)
      await workers.settled(APP)
      expect(clear).toHaveBeenCalledOnce()
    })

    it('leaves the workers of an app nothing unchecked answered for, and of another origin that was answered', async () => {
      const clear = vi.fn(async () => {})
      const unchecked = answers(ORIGIN)
      const workers = createChoiceWorkers(() => [{ clearStorageData: clear }], (origin) => origin === APP, unchecked)
      workers.drop(APP)
      await workers.settled(APP)
      expect(clear).not.toHaveBeenCalled()
      workers.drop(ORIGIN)
      await workers.settled(ORIGIN)
      expect(clear).toHaveBeenCalledOnce()
      expect(unchecked.has(ORIGIN)).toBe(false)
    })

    it('counts an answer that arrives while the workers go off for the next change', async () => {
      const held = gated()
      const unchecked = answers(APP)
      const workers = createChoiceWorkers(() => [held.session], (origin) => origin === APP, unchecked)
      workers.drop(APP)
      expect(unchecked.has(APP)).toBe(false)
      unchecked.restore(APP)
      held.release(0)
      await workers.settled(APP)
      expect(unchecked.has(APP)).toBe(true)
    })

    it('puts the note back when the workers could not be taken off, so the next change tries again', async () => {
      const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
      const unchecked = answers(APP)
      const workers = createChoiceWorkers(() => [{ clearStorageData: async () => { throw new Error('gone') } }], (origin) => origin === APP, unchecked)
      workers.drop(APP)
      await workers.settled(APP)
      expect(unchecked.has(APP)).toBe(true)
      reported.mockRestore()
    })
  })

  it('settles only once the clear has ended, so a reload waits for it', async () => {
    const held = gated()
    const workers = createChoiceWorkers(() => [held.session])
    workers.drop(ORIGIN)
    let settled = false
    const waiting = workers.settled(ORIGIN).then(() => { settled = true })
    await Promise.resolve()
    expect(held.calls).toEqual([{ origin: ORIGIN, storages: ['serviceworkers', 'cachestorage'] }])
    expect(settled).toBe(false)
    held.release(0)
    await waiting
    expect(settled).toBe(true)
  })

  it('has nothing to wait for when no drop was started', async () => {
    await expect(createChoiceWorkers(() => []).settled(ORIGIN)).resolves.toBeUndefined()
  })

  it('goes on with the other sessions when one fails, and says so', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    const next = vi.fn(async () => {})
    const workers = createChoiceWorkers(() => [{ clearStorageData: async () => { throw new Error('gone') } }, { clearStorageData: next }])
    workers.drop(ORIGIN)
    await workers.settled(ORIGIN)
    expect(next).toHaveBeenCalledOnce()
    expect(reported).toHaveBeenCalled()
    reported.mockRestore()
  })

  it('waits for every drop started for the origin, the earlier one included', async () => {
    const held = gated()
    const workers = createChoiceWorkers(() => [held.session])
    workers.drop(ORIGIN)
    workers.drop(ORIGIN)
    let settled = false
    const waiting = workers.settled(ORIGIN).then(() => { settled = true })
    held.release(1)
    for (let turn = 0; turn < 5; turn++) await Promise.resolve()
    expect(settled).toBe(false)
    held.release(0)
    await waiting
    expect(held.calls).toHaveLength(2)
  })
})

