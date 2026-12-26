import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFolderGate, RENAME_WAIT_MS } from '../folder-gate.js'

const never = new Promise<never>(() => {})

afterEach(() => { vi.useRealTimers() })

describe('a picked folder\'s gate', () => {
  it('holds a rename until the calls before it are done', async () => {
    const gate = createFolderGate()
    const order: string[] = []
    let finish = (): void => {}
    const read = gate('/a', false, async () => { await new Promise<void>((resolve) => { finish = resolve }); order.push('read') })
    const rename = gate('/a', true, async () => { order.push('rename') })
    await new Promise((resolve) => setImmediate(resolve))
    expect(order).toEqual([])
    finish()
    await Promise.all([read, rename])
    expect(order).toEqual(['read', 'rename'])
  })

  it('refuses a rename, and never runs it, when a call before it does not return', async () => {
    vi.useFakeTimers()
    const gate = createFolderGate()
    void gate('/a', false, async () => await never)
    const work = vi.fn(async () => {})
    const rename = expect(gate('/a', true, work)).rejects.toMatchObject({ code: 'unavailable' })
    const after = gate('/a', false, async () => 'read')
    await vi.advanceTimersByTimeAsync(RENAME_WAIT_MS)
    await rename
    await expect(after).resolves.toBe('read')
    expect(work).not.toHaveBeenCalled()
  })

  it('leaves no timer behind a rename that ran', async () => {
    vi.useFakeTimers()
    const gate = createFolderGate()
    const read = gate('/a', false, async () => {})
    await Promise.all([read, gate('/a', true, async () => {})])
    expect(vi.getTimerCount()).toBe(0)
  })
})
