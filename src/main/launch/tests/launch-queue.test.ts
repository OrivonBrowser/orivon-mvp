import { describe, expect, it, vi } from 'vitest'
import { createLaunchQueue } from '../launch-queue.js'
import type { LaunchRequest } from '../launch-request.js'

const turn = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }
const open = (url: string): LaunchRequest => ({ kind: 'open', urls: [url] })

describe('what is asked of a browser still starting', () => {
  it('reads and answers a launch only once the start has ended, in the order it arrived', async () => {
    const answered = vi.fn()
    const queue = createLaunchQueue(answered)
    let rows = false
    const read = vi.fn(() => open(rows ? 'https://served.example/' : 'unread'))
    queue.ask(read)
    queue.ask(() => open('https://second.example/'))
    await turn()
    expect(read).not.toHaveBeenCalled()
    rows = true
    queue.markStarted()
    await turn()
    expect(answered.mock.calls).toEqual([[open('https://served.example/')], [open('https://second.example/')]])
  })

  it('brings the first window forward for a new window with no address asked before the start ended, and not after', async () => {
    const answered = vi.fn()
    const queue = createLaunchQueue(answered)
    queue.ask(() => ({ kind: 'window', urls: [] }))
    queue.markStarted()
    await turn()
    queue.ask(() => ({ kind: 'window', urls: [] }))
    await turn()
    expect(answered.mock.calls).toEqual([[{ kind: 'open', urls: [] }], [{ kind: 'window', urls: [] }]])
  })

  it('asks for nothing when what arrived reads as nothing', async () => {
    const answered = vi.fn()
    const queue = createLaunchQueue(answered)
    queue.ask(() => undefined)
    queue.markStarted()
    await turn()
    expect(answered).not.toHaveBeenCalled()
    expect(queue.hasStarted()).toBe(true)
  })
})
