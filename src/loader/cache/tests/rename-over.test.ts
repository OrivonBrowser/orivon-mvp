import { describe, expect, it } from 'vitest'
import { RENAME_BUDGET_MS, renameOver } from '../rename-over.js'
import type { RenameIo } from '../rename-over.js'

const refused = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: refused`), { code })

/** A rename that fails with each of `failures` in turn and then lands, on `platform`, with the waits it was asked for recorded. */
function scripted (platform: NodeJS.Platform, failures: readonly Error[]): { io: RenameIo, calls: string[], waits: number[] } {
  const calls: string[] = []
  const waits: number[] = []
  const io: RenameIo = {
    platform,
    rename: async (from, to) => {
      calls.push(`${from} -> ${to}`)
      const failure = failures[calls.length - 1]
      if (failure !== undefined) throw failure
    },
    wait: async (ms) => { waits.push(ms) }
  }
  return { io, calls, waits }
}

describe('renameOver', () => {
  it.each(['EPERM', 'EACCES', 'EBUSY'])('on Windows, a rename refused twice with %s is tried again and lands', async (code) => {
    const { io, calls, waits } = scripted('win32', [refused(code), refused(code)])
    await renameOver('staged', 'code/index.html', io)
    expect(calls).toEqual(Array(3).fill('staged -> code/index.html'))
    expect(waits).toEqual([10, 20])
  })

  it('on Windows, any other error is thrown at once', async () => {
    const failure = refused('ENOENT')
    const { io, calls, waits } = scripted('win32', [failure])
    await expect(renameOver('a', 'b', io)).rejects.toBe(failure)
    expect(calls).toHaveLength(1)
    expect(waits).toEqual([])
  })

  it('on Windows, an error with no code is thrown at once', async () => {
    const failure = new Error('not a system error')
    const { io, calls } = scripted('win32', [failure])
    await expect(renameOver('a', 'b', io)).rejects.toBe(failure)
    expect(calls).toHaveLength(1)
  })

  it.each(['linux', 'darwin'] as const)('on %s, EPERM is thrown at once', async (platform) => {
    const failure = refused('EPERM')
    const { io, calls, waits } = scripted(platform, [failure, failure])
    await expect(renameOver('a', 'b', io)).rejects.toBe(failure)
    expect(calls).toHaveLength(1)
    expect(waits).toEqual([])
  })

  it('on Windows, the wait grows to a ceiling, and past the bound the last error is thrown as it came', async () => {
    const failures = Array.from({ length: 10_000 }, () => refused('EBUSY'))
    const { io, calls, waits } = scripted('win32', failures)
    const thrown = await renameOver('a', 'b', io).catch((error: unknown) => error)
    expect(thrown).toBe(failures[calls.length - 1])
    expect(waits.slice(0, 12)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 100, 100])
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(RENAME_BUDGET_MS)
    expect(calls).toHaveLength(waits.length + 1)
  })
})
