// How many IPNS names the verifier host says it keeps findable: the message is checked as everything from the host is, and main draws what it says again only when the count changes.
import { describe, expect, it, vi } from 'vitest'
import { hostKeeps, keptNamesCount } from '../host-keeps.js'
import { isFromHost } from '../host-messages.js'
import type { VerifierStore } from '../verifier-store.js'

describe('isFromHost names-kept', () => {
  it.each([0, 1, 24])('accepts a count of %s', (count) => {
    expect(isFromHost({ type: 'names-kept', count })).toBe(true)
  })

  it.each([[-1], [1.5], ['3'], [Number.NaN], [undefined], [null]])('refuses a count of %s', (count) => {
    expect(isFromHost({ type: 'names-kept', count })).toBe(false)
  })
})

describe('what main keeps of the names the host keeps findable', () => {
  const events = (changed = vi.fn()): { namesKept: (count: number) => void, changed: ReturnType<typeof vi.fn> } => {
    const { namesKept } = hostKeeps({ store: () => ({}) as VerifierStore, choose: () => {}, changed })
    if (namesKept === undefined) throw new Error('the host\'s count is not an event')
    return { namesKept, changed }
  }

  it('holds the count the host last said, and draws again only when it changed', () => {
    const { namesKept, changed } = events()
    namesKept(0)
    expect(keptNamesCount()).toBe(0)
    expect(changed).not.toHaveBeenCalled()
    namesKept(3)
    expect(keptNamesCount()).toBe(3)
    expect(changed).toHaveBeenCalledTimes(1)
    namesKept(3)
    expect(changed).toHaveBeenCalledTimes(1)
    namesKept(0)
    expect(keptNamesCount()).toBe(0)
    expect(changed).toHaveBeenCalledTimes(2)
  })
})
