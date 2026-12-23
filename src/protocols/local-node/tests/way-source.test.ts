import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FromNode, ToNode } from '../protocol.js'
import type { ParentChannel } from '../route-source.js'
import { WAY_TIMEOUT_MS, createParentWaySource } from '../way-source.js'

function channel (): ParentChannel & { asked: FromNode[], send: (message: ToNode) => void } {
  const asked: FromNode[] = []
  let listener: ((message: ToNode) => void) | undefined
  return { asked, post: (message) => { asked.push(message) }, listen: (next) => { listener = next }, send: (message) => { listener?.(message) } }
}

afterEach(() => { vi.useRealTimers() })

describe('asking main which way a connection goes', () => {
  it('asks for each connection, and gives each its own answer', async () => {
    const c = channel()
    const ways = createParentWaySource(c)
    const first = ways.ask('8.8.8.8', 4001)
    const second = ways.ask('8.8.4.4', 443)
    expect(c.asked).toEqual([{ type: 'way-ask', id: 1, host: '8.8.8.8', port: 4001 }, { type: 'way-ask', id: 2, host: '8.8.4.4', port: 443 }])
    c.send({ type: 'way', id: 2, way: { kind: 'direct' } })
    c.send({ type: 'way', id: 1, way: { kind: 'refused' } })
    expect(await first).toEqual({ kind: 'refused' })
    expect(await second).toEqual({ kind: 'direct' })
  })

  it('rejects when main does not answer in time, and an answer after that reaches nobody', async () => {
    vi.useFakeTimers()
    const c = channel()
    const ways = createParentWaySource(c)
    const asked = ways.ask('8.8.8.8', 4001)
    const settled = expect(asked).rejects.toThrow('did not say')
    await vi.advanceTimersByTimeAsync(WAY_TIMEOUT_MS)
    await settled
    c.send({ type: 'way', id: 1, way: { kind: 'direct' } })
  })

  it('says when the proxy moved', () => {
    const c = channel()
    let resets = 0
    createParentWaySource(c).onReset(() => { resets += 1 })
    c.send({ type: 'route-reset' })
    expect(resets).toBe(1)
  })
})
