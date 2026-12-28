import { describe, expect, it } from 'vitest'
import { LOW_MEMORY_SHARE, MEMORY_CHECK_MS, isLow, readMemory } from '../memory-pressure.js'
import type { MemorySource } from '../memory-pressure.js'

const GB = 1024 ** 3
const MB = 1024 ** 2

/** A system that answers: `os.freemem()` says `freemem`, `process.availableMemory()` says `available`. */
const system = (platform: NodeJS.Platform, freemem: number, available: number, total = 16 * GB): MemorySource => ({ platform, freemem: () => freemem, availableMemory: () => available, totalmem: () => total })

describe('how the machine\'s free memory is read', () => {
  it('checks every ten seconds, against a line of a tenth of the machine\'s memory', () => {
    expect(MEMORY_CHECK_MS).toBe(10_000)
    expect(LOW_MEMORY_SHARE).toBe(0.1)
  })

  it('reads os.freemem() on Linux and on Windows, which libuv takes from MemAvailable and from the available physical memory', () => {
    for (const platform of ['linux', 'win32'] as const) {
      expect(readMemory(system(platform, 6 * GB, 1 * MB))).toEqual({ freeMb: 6144, lineMb: 1638 })
    }
  })

  it('reads process.availableMemory() on macOS, where os.freemem() is the free pages alone and reads low on a machine with room to spare', () => {
    expect(readMemory(system('darwin', 200 * MB, 5 * GB))).toEqual({ freeMb: 5120, lineMb: 1638 })
    expect(isLow(readMemory(system('darwin', 200 * MB, 5 * GB))!)).toBe(false)
  })

  it('answers undefined when the system could not answer, so an unreadable figure is never a shortage', () => {
    expect(readMemory(system('linux', 0, 0))).toBeUndefined()
    expect(readMemory(system('darwin', 6 * GB, 0))).toBeUndefined()
    expect(readMemory(system('win32', 6 * GB, 6 * GB, 0))).toBeUndefined()
    expect(readMemory(system('linux', Number.NaN, 0))).toBeUndefined()
  })

  it('says the memory is short only below the line, and not at it', () => {
    expect(isLow({ freeMb: 1637, lineMb: 1638 })).toBe(true)
    expect(isLow({ freeMb: 1638, lineMb: 1638 })).toBe(false)
    expect(isLow(readMemory(system('linux', 1 * GB, 0))!)).toBe(true)
    expect(isLow(readMemory(system('linux', 2 * GB, 0))!)).toBe(false)
  })
})
