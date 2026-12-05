import { describe, expect, it, vi } from 'vitest'
import { PENDING_RESOLVERS, createPendingResolvers, pendingRowId } from '../pending-resolvers.js'

describe('the namespaces of the resolvers still to be added', () => {
  it('keep the namespaces in lower case, once each, and tell the listeners only of a change', () => {
    const pending = createPendingResolvers()
    const heard = vi.fn()
    const stop = pending.onChange(heard)
    pending.set(['.OG', '.eth', '.eth'])
    expect(pending.list()).toEqual(['.eth', '.og'])
    pending.set(['.og', '.eth'])
    expect(heard).toHaveBeenCalledTimes(1)
    pending.set([])
    expect(pending.list()).toEqual([])
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
    pending.set(['.eth'])
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('name the closed row after the namespace, and hold nothing before the install subsystem tells it', () => {
    expect(pendingRowId('.eth')).toBe('pending:.eth')
    expect(PENDING_RESOLVERS.list()).toEqual([])
  })
})
