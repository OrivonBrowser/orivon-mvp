import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECKPOINT_WAIT_MS, createCheckpointAsker } from '../checkpoint-asker.js'
import type { FromHost } from '../protocol.js'

const ROOT = `0x${'66'.repeat(32)}`

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function asker (): { ask: ReturnType<typeof createCheckpointAsker>, posted: FromHost[] } {
  const posted: FromHost[] = []
  return { ask: createCheckpointAsker((message) => { posted.push(message) }), posted }
}

describe('the host asking main for a test network\'s checkpoint', () => {
  it('posts one question for each ask, with an id of its own, and resolves with the root main gives', async () => {
    const { ask, posted } = asker()
    const sepolia = ask.ask('sepolia')
    const hoodi = ask.ask('hoodi')
    expect(posted).toEqual([{ type: 'checkpoint-wanted', id: 1, network: 'sepolia' }, { type: 'checkpoint-wanted', id: 2, network: 'hoodi' }])
    ask.reply({ type: 'checkpoint-given', id: 2, root: ROOT })
    ask.reply({ type: 'checkpoint-given', id: 1 })
    expect(await hoodi).toBe(ROOT)
    expect(await sepolia).toBeUndefined()
  })

  it('gives up on a main that does not answer, and the question is then closed', async () => {
    const { ask } = asker()
    const sepolia = ask.ask('sepolia')
    await vi.advanceTimersByTimeAsync(CHECKPOINT_WAIT_MS)
    expect(await sepolia).toBeUndefined()
    expect(() => { ask.reply({ type: 'checkpoint-given', id: 1, root: ROOT }) }).not.toThrow()
  })

  it('drops an answer to a question that is not open, and one that comes twice', async () => {
    const { ask } = asker()
    ask.reply({ type: 'checkpoint-given', id: 7, root: ROOT })
    const sepolia = ask.ask('sepolia')
    ask.reply({ type: 'checkpoint-given', id: 1, root: ROOT })
    ask.reply({ type: 'checkpoint-given', id: 1 })
    expect(await sepolia).toBe(ROOT)
  })
})
