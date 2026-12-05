import { describe, expect, it, vi } from 'vitest'
import { isConditionWords } from '../../../../integrations/condition-report.js'
import { NO_NET_WORDS, NODE_CONDITION_ID, heldNetOf } from '../net-guard.js'
import type { Host } from '../net-guard.js'

const surface = (net: Host['net'], condition = vi.fn()): Host => ({ condition, ...(net === undefined ? {} : { net }) }) as unknown as Host

describe('the node page without a network', () => {
  it('reports why under the node condition, in words a condition may hold, and hands back nothing to run on', () => {
    const condition = vi.fn()
    const held = heldNetOf(surface(undefined, condition))
    expect(held).toEqual({ ok: false, words: NO_NET_WORDS })
    expect(condition).toHaveBeenCalledExactlyOnceWith(NODE_CONDITION_ID, NO_NET_WORDS)
    expect(isConditionWords(NO_NET_WORDS)).toBe(true)
  })

  it('hands back the host and its sockets when the host holds the network, and says nothing', () => {
    const condition = vi.fn()
    const net = { listen: vi.fn(), udpBind: vi.fn() } as unknown as Host['net']
    const host = surface(net, condition)
    expect(heldNetOf(host)).toEqual({ ok: true, host, net })
    expect(condition).not.toHaveBeenCalled()
  })

  it('has no condition to report when there is no surface at all', () => {
    expect(heldNetOf(undefined)).toMatchObject({ ok: false })
  })
})
