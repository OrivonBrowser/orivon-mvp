import { describe, expect, it, vi } from 'vitest'
import { netFetchCapped } from '../loopback-fetch.js'

const fetch = vi.fn(async () => new Response('pack'))
vi.mock('electron', () => ({ net: { fetch: (...args: unknown[]) => (fetch as (...rest: unknown[]) => unknown)(...args) } }))

describe('the read of a dev server\'s pack', () => {
  it('goes past the HTTP cache, so a rebuilt file is read', async () => {
    await netFetchCapped('http://127.0.0.1:5173/pack/pack.json', 100)
    expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:5173/pack/pack.json', expect.objectContaining({ cache: 'no-store' }))
  })
})
