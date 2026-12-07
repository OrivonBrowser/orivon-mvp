import { describe, expect, it, vi } from 'vitest'
import { swarmWakeRow } from '../wake-row.js'

const host = {
  refusal: (reason: string): Error => Object.assign(new Error(reason), { kind: 'refusal' }),
  unavailable: (words: string): Error => Object.assign(new Error(words), { kind: 'unavailable' })
}

/** What the page's host hands every function it provides before the asker's arguments. */
const CONTEXT = Object.freeze({ depth: 0 })

describe('the row the page provides for SWARM_0_1 while the reads are not its own', () => {
  it.each(['not a reference', '', '0x' + 'a'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'a'.repeat(129), 'g'.repeat(64), 7, undefined])('refuses %j as a refusal, before anything starts', async (reference) => {
    const wake = vi.fn(async () => {})
    await expect(swarmWakeRow(host, wake).get(CONTEXT, reference)).rejects.toMatchObject({ kind: 'refusal' })
    expect(wake).not.toHaveBeenCalled()
  })

  it.each(['a'.repeat(64), 'A1'.repeat(32), 'b'.repeat(128)])('starts the node for the reference %j and answers unavailable', async (reference) => {
    const wake = vi.fn(async () => {})
    await expect(swarmWakeRow(host, wake).get(CONTEXT, reference)).rejects.toMatchObject({ kind: 'unavailable', message: 'the Swarm node is starting' })
    expect(wake).toHaveBeenCalledOnce()
  })

  it('carries the node\'s own failure when it cannot start', async () => {
    await expect(swarmWakeRow(host, async () => { throw new Error('the node could not be set up') }).get(CONTEXT, 'a'.repeat(64))).rejects.toThrow('the node could not be set up')
  })
})
