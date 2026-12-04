import { describe, expect, it } from 'vitest'
import { createHostMemory } from '../host-memory.js'
import type { HostProcessAdapter } from '../host-process.js'

const adapterOf = (pid: number | undefined): HostProcessAdapter => ({ pid } as unknown as HostProcessAdapter)

describe('the memory a host\'s process holds', () => {
  it('is the process\'s working set in MB, read by the host\'s process id', () => {
    const memory = createHostMemory({ processes: () => [{ pid: 7, kb: 307_200 }, { pid: 8, kb: 51_200 }] })
    expect(memory(adapterOf(7))).toBe(300)
    expect(memory(adapterOf(8))).toBe(50)
  })

  it('is unknown for a host with no process id and for one the listing does not name', () => {
    const memory = createHostMemory({ processes: () => [{ pid: 7, kb: 1024 }] })
    expect(memory(adapterOf(undefined))).toBeUndefined()
    expect(memory(adapterOf(9))).toBeUndefined()
  })

  it('lists the processes once for every host asked within the listing\'s age, and again after it', () => {
    let listings = 0
    const clock = { at: 0 }
    const memory = createHostMemory({ processes: () => { listings += 1; return [{ pid: 7, kb: 1024 }] }, now: () => clock.at, maxAgeMs: 100 })
    memory(adapterOf(7))
    memory(adapterOf(7))
    expect(listings).toBe(1)
    clock.at = 101
    memory(adapterOf(7))
    expect(listings).toBe(2)
  })

  it('is unknown, and counts nothing, when the listing fails', () => {
    const memory = createHostMemory({ processes: () => { throw new Error('no metrics') } })
    expect(memory(adapterOf(7))).toBeUndefined()
  })
})
