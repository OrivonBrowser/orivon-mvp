import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { HOP_MARGIN_MS, MAX_CALL_DEPTH, nested, topLevel } from '../call-context.js'

const SITE = 'https://bisq.eth'
const NODE = 'integration:https://node.example#bitcoin'
const RESOLVER = 'integration:https://ens.example#resolver'

describe('topLevel', () => {
  it('starts at depth 1 with the deadline it was given', () => {
    expect(topLevel(SITE, 1000, 5000)).toEqual({ caller: SITE, depth: 1, deadlineAt: 6000 })
  })

  it('carries whom the chain serves when told', () => {
    expect(topLevel(SITE, 0, 100, 'the load of bisq.eth').onBehalfOf).toBe('the load of bisq.eth')
  })

  it('carries the web contents of the page that asked, down a chain, when told', () => {
    expect(topLevel(SITE, 0, 100, undefined, 7).sender).toBe(7)
    const result = nested(topLevel(SITE, 0, 10_000, undefined, 7), NODE, 0)
    expect(result.ok && result.context.sender).toBe(7)
    expect('sender' in topLevel(SITE, 0, 100)).toBe(false)
  })

  it('never allows more than the longest a call may take', () => {
    expect(topLevel(SITE, 0, 10 * USE_LIMITS.maxCallMs).deadlineAt).toBe(USE_LIMITS.maxCallMs)
  })
})

describe('nested', () => {
  it('goes one level deeper under another caller and keeps whom it serves', () => {
    const parent = topLevel(SITE, 0, 10_000, 'the load of bisq.eth')
    const result = nested(parent, RESOLVER, 100)
    expect(result).toEqual({
      ok: true,
      context: { caller: RESOLVER, onBehalfOf: 'the load of bisq.eth', depth: 2, deadlineAt: 10_000 - HOP_MARGIN_MS }
    })
  })

  it('leaves out onBehalfOf when the chain has none', () => {
    const result = nested(topLevel(SITE, 0, 10_000), NODE, 0)
    expect(result.ok && 'onBehalfOf' in result.context).toBe(false)
  })

  it('takes a hop margin of its own', () => {
    const result = nested(topLevel(SITE, 0, 10_000), NODE, 0, 1000)
    expect(result.ok && result.context.deadlineAt).toBe(9000)
  })

  it('allows depth 4 and refuses depth 5 as a limit', () => {
    let context = topLevel(SITE, 0, 60_000)
    for (let depth = 2; depth <= MAX_CALL_DEPTH; depth += 1) {
      const result = nested(context, NODE, 0)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.context.depth).toBe(depth)
      context = result.context
    }
    expect(context.depth).toBe(4)
    expect(nested(context, NODE, 0)).toEqual({ ok: false, code: 'limit' })
  })

  it('refuses as a timeout when no time is left after the margin', () => {
    const parent = topLevel(SITE, 0, 1000)
    expect(nested(parent, NODE, 750)).toEqual({ ok: false, code: 'timeout' })
    expect(nested(parent, NODE, 749).ok).toBe(true)
    expect(nested(parent, NODE, 5000)).toEqual({ ok: false, code: 'timeout' })
  })

  it('shrinks the time by one margin at every hop', () => {
    let context = topLevel(SITE, 0, 10_000)
    for (let hop = 0; hop < 3; hop += 1) {
      const result = nested(context, NODE, 0)
      if (!result.ok) throw new Error('unexpected refusal')
      context = result.context
    }
    expect(context.deadlineAt).toBe(10_000 - 3 * HOP_MARGIN_MS)
  })

  it('reports the depth before the deadline when both are spent', () => {
    let context = topLevel(SITE, 0, 60_000)
    for (let hop = 0; hop < 3; hop += 1) {
      const result = nested(context, NODE, 0)
      if (result.ok) context = result.context
    }
    expect(nested(context, NODE, 1_000_000)).toEqual({ ok: false, code: 'limit' })
  })
})
