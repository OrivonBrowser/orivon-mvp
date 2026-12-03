import { describe, expect, it } from 'vitest'
import type { SlotClaim } from '../../resolution/slots.js'
import { BlockCache, NO_BLOCK_MEMORY } from '../cache.js'
import type { BlockMemory, SharedFetch } from '../cache.js'

const signal = new AbortController().signal

/** One fetch shared in `memory` that never settles, and the claim it was started with. */
function started (memory: BlockMemory): { share: () => SharedFetch, claim: () => SlotClaim } {
  let claim: SlotClaim | undefined
  const share = (): SharedFetch => memory.share('https://app.example', 'key', async (_signal, _onRefusal, given) => {
    claim = given
    return await new Promise<Uint8Array>(() => {})
  })
  return { share, claim: () => claim! }
}

describe('the claim of a shared fetch', () => {
  for (const [name, memory] of [['a block cache', new BlockCache()], ['no block memory', NO_BLOCK_MEMORY]] as const) {
    it(`stays behind while every caller asks from behind, in ${name}`, () => {
      const fetch = started(memory)
      void fetch.share().join(signal, () => {}, true)
      void fetch.share().join(signal, () => {}, true)
      expect(fetch.claim().behind).toBe(true)
    })
  }

  it('is raised by a caller in front that joins a fetch started from behind, and stays raised', () => {
    const memory = new BlockCache()
    const fetch = started(memory)
    void fetch.share().join(signal, () => {}, true)
    void fetch.share().join(signal, () => {})
    void fetch.share().join(signal, () => {}, true)
    expect(fetch.claim().behind).toBe(false)
  })

  it('is in front for a caller that says nothing', () => {
    const fetch = started(new BlockCache())
    void fetch.share().join(signal, () => {})
    expect(fetch.claim().behind).toBe(false)
  })

  it('is not raised by a caller that had already left', async () => {
    const fetch = started(new BlockCache())
    void fetch.share().join(signal, () => {}, true)
    await expect(fetch.share().join(AbortSignal.abort(new Error('left')), () => {})).rejects.toThrow('left')
    expect(fetch.claim().behind).toBe(true)
  })
})
