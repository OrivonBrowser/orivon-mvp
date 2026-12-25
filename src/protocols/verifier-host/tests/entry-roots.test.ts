// The verifier host's own Node connections trust the roots the system holds from the moment it starts.

import { describe, expect, it, vi } from 'vitest'

const trust = vi.hoisted(() => vi.fn(async () => []))
vi.mock('electron', () => ({ net: {} }))
vi.mock('../../system-roots.js', () => ({ systemRoots: { trust } }))

describe('the verifier host at its start', () => {
  it('trusts the system\'s roots', async () => {
    Object.defineProperty(process, 'parentPort', { value: { on: () => {}, postMessage: () => {} }, configurable: true })
    await import('../entry.js')
    expect(trust).toHaveBeenCalledOnce()
  })
})
