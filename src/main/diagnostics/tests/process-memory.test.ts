import { describe, expect, it } from 'vitest'
import { createProcessMemory, memoryInputOf, memoryNote } from '../process-memory.js'
import type { ProcessMemoryDeps } from '../process-memory.js'

const rollup = (pss: number): string => `00400000-7fff00000000 ---p 00000000 00:00 0    [rollup]\nRss:              99000 kB\nPss:              ${String(pss)} kB\nPss_Anon:             1 kB\n`
const HOST = { pid: 7, workingSetKb: 90_000, privateKb: 11_000 }

function setup (platform: NodeJS.Platform, readRollup: ProcessMemoryDeps['readRollup']): { read: ReturnType<typeof createProcessMemory>, clock: { at: number } } {
  const clock = { at: 0 }
  return { read: createProcessMemory({ platform, readRollup, now: () => clock.at }), clock }
}

describe('a process\'s own memory', () => {
  it('is the proportional set size on Linux, never the working set that counts shared pages in every process', async () => {
    const { read } = setup('linux', async (pid) => rollup(pid === 7 ? 12_000 : 30_000))
    expect([...await read([HOST, { pid: 8, workingSetKb: 100_000 }])]).toEqual([[7, 12_000], [8, 30_000]])
  })

  it('is the working set for a process Linux will not let be read, or whose answer has no figure', async () => {
    const refused = setup('linux', async () => { throw new Error('EACCES') })
    expect((await refused.read([HOST])).get(7)).toBe(90_000)
    const odd = setup('linux', async () => 'Rss: 4 kB\n')
    expect((await odd.read([HOST])).get(7)).toBe(90_000)
  })

  it('is the private bytes on Windows and the working set on macOS, with nothing read from disk', async () => {
    const never = async (): Promise<string> => { throw new Error('read') }
    expect((await setup('win32', never).read([HOST])).get(7)).toBe(11_000)
    expect((await setup('win32', never).read([{ pid: 7, workingSetKb: 90_000 }])).get(7)).toBe(90_000)
    expect((await setup('darwin', never).read([HOST])).get(7)).toBe(90_000)
  })

  it('answers from a reading less than a second old, and reads again after it', async () => {
    let held = 12_000
    const { read, clock } = setup('linux', async () => rollup(held))
    expect((await read([HOST])).get(7)).toBe(12_000)
    held = 20_000
    clock.at = 999
    expect((await read([HOST])).get(7)).toBe(12_000)
    clock.at = 1_000
    expect((await read([HOST])).get(7)).toBe(20_000)
  })

  it('runs one reading at a time, so two places asking together share it', async () => {
    let open = 0
    let most = 0
    const { read } = setup('linux', async () => {
      most = Math.max(most, ++open)
      await new Promise((resolve) => setImmediate(resolve))
      open--
      return rollup(12_000)
    })
    const [first, second] = await Promise.all([read([HOST]), read([HOST, { pid: 8, workingSetKb: 1 }])])
    expect(most).toBe(1)
    expect(first.get(7)).toBe(12_000)
    expect(second.get(7)).toBe(12_000)
  })

  it('takes both figures from Electron\'s metric', () => {
    expect(memoryInputOf({ pid: 7, memory: { workingSetSize: 90_000, privateBytes: 11_000 } })).toEqual(HOST)
  })

  it('says what the figure is on each system', () => {
    expect(memoryNote('linux')).toMatch(/share of what processes have in common/)
    expect(memoryNote('win32')).toMatch(/without what processes have in common/)
    expect(memoryNote('darwin')).toMatch(/total reads high/)
  })
})
