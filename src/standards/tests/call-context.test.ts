import { afterEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { HOP_MARGIN_MS, MAX_CALL_DEPTH, NO_DEADLINE, armDeadline, armIn, hasDeadline, nested, topLevel } from '../call-context.js'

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

  it('carries the tunnel of the website it serves down a chain, at every depth, when told, and names none otherwise', () => {
    const first = topLevel('internal:verifier', 0, 10_000, 'load of bisq.eth', undefined, undefined, undefined, 'nym')
    expect(first.tunnel).toBe('nym')
    const second = nested(first, RESOLVER, 0)
    const third = second.ok ? nested(second.context, NODE, 0) : second
    expect(second.ok && second.context.tunnel).toBe('nym')
    expect(third.ok && third.context.tunnel).toBe('nym')
    expect('tunnel' in topLevel(SITE, 0, 100)).toBe(false)
    const direct = nested(topLevel(SITE, 0, 10_000), NODE, 0)
    expect(direct.ok && 'tunnel' in direct.context).toBe(false)
  })
})

describe('nested', () => {
  it('goes one level deeper under another caller and keeps whom it serves', () => {
    const parent = topLevel(SITE, 0, 10_000, 'the load of bisq.eth')
    const result = nested(parent, RESOLVER, 100)
    expect(result).toEqual({
      ok: true,
      context: { caller: RESOLVER, root: SITE, onBehalfOf: 'the load of bisq.eth', depth: 2, deadlineAt: 10_000 - HOP_MARGIN_MS }
    })
  })

  it('names the principal that made the first call at every depth, and none on the first call', () => {
    const first = topLevel(SITE, 0, 10_000)
    expect('root' in first).toBe(false)
    const second = nested(first, RESOLVER, 0)
    const third = second.ok ? nested(second.context, NODE, 0) : second
    expect(second.ok && second.context.root).toBe(SITE)
    expect(third.ok && third.context.root).toBe(SITE)
    expect(third.ok && third.context.caller).toBe(NODE)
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

describe('a call with no deadline', () => {
  afterEach(() => { vi.useRealTimers() })

  it('is topLevel with no deadline given, and says it has none', () => {
    const context = topLevel(SITE, 1000, undefined)
    expect(context.deadlineAt).toBe(NO_DEADLINE)
    expect(hasDeadline(context.deadlineAt)).toBe(false)
    expect(hasDeadline(topLevel(SITE, 1000, 5000).deadlineAt)).toBe(true)
  })

  it('passes none down a chain: a nested call is never refused for time, however late it is made', () => {
    let context = topLevel(SITE, 0, undefined)
    for (let hop = 2; hop <= MAX_CALL_DEPTH; hop += 1) {
      const result = nested(context, NODE, 10 ** 15)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.context.deadlineAt).toBe(NO_DEADLINE)
      context = result.context
    }
    expect(nested(context, NODE, 0)).toEqual({ ok: false, code: 'limit' })
  })

  it('arms a timer at a deadline and arms nothing for a call with none', () => {
    vi.useFakeTimers()
    const fired = vi.fn()
    const timer = armDeadline(60_000, 0, fired)
    expect(timer).toBeDefined()
    vi.advanceTimersByTime(59_999)
    expect(fired).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fired).toHaveBeenCalledTimes(1)

    const never = vi.fn()
    expect(armDeadline(NO_DEADLINE, 0, never)).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(10 ** 10)
    expect(never).not.toHaveBeenCalled()
  })

  it('arms a delay as given, and none for an infinite one, which a timer would fire at once', () => {
    vi.useFakeTimers()
    const fired = vi.fn()
    expect(armIn(500, fired)).toBeDefined()
    expect(armIn(-5, fired)).toBeDefined()
    vi.advanceTimersByTime(0)
    expect(fired).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(500)
    expect(fired).toHaveBeenCalledTimes(2)
    const never = vi.fn()
    expect(armIn(Number.POSITIVE_INFINITY, never)).toBeUndefined()
    expect(armDeadline(6000, 9000, never)).toBeDefined()
    vi.advanceTimersByTime(0)
    expect(never).toHaveBeenCalledTimes(1)
  })
})
