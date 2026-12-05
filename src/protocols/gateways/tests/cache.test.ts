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

describe('a fetch in flight when a space is forgotten', () => {
  const SPACE = 'https://deleted.example'
  const OTHER = 'https://other.example'
  const block = new Uint8Array([1, 2, 3])
  const tick = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

  /**
   * A fetch that reports its bytes by `remember`, as the readers' do once they have checked them, when `finish` is called. One that `heeds` its signal gives up when it is
   * aborted; one that does not is the fetch whose last step (a check on a worker) is already under way when the space is forgotten.
   */
  function late (cache: BlockCache, partition: string, key: string, heeds = false): { readonly fetch: SharedFetch, readonly finish: () => void, readonly stopped: () => boolean } {
    let release: () => void = () => {}
    let sharedSignal: AbortSignal | undefined
    const fetch = cache.share(partition, key, async (given) => {
      sharedSignal = given
      await new Promise<void>((resolve, reject) => {
        release = resolve
        if (heeds) given.addEventListener('abort', () => { reject(given.reason as Error) }, { once: true })
      })
      cache.remember(partition, key, block)
      return block
    })
    return { fetch, finish: () => { release() }, stopped: () => sharedSignal?.aborted === true }
  }

  it('keeps nothing: the remember that follows the forget is dropped, and the other spaces keep theirs', async () => {
    const cache = new BlockCache()
    const gone = late(cache, SPACE, 'a')
    const kept = late(cache, OTHER, 'a')
    void gone.fetch.join(signal, () => {}).catch(() => undefined)
    void kept.fetch.join(signal, () => {}).catch(() => undefined)
    cache.forget(SPACE)
    gone.finish()
    kept.finish()
    await tick()

    expect(cache.recall(SPACE, 'a')).toBeUndefined()
    expect(cache.recall(OTHER, 'a')).toEqual(block)
  })

  it('is stopped, and its callers are told, so a fetch of a deleted site does not run on', async () => {
    const cache = new BlockCache()
    const gone = late(cache, SPACE, 'a', true)
    const joined = gone.fetch.join(signal, () => {})
    cache.forget(SPACE)

    await expect(joined).rejects.toThrow(/forgotten/u)
    expect(gone.stopped()).toBe(true)
  })

  it('is not joined by a read that asks for the key afterwards: it starts a fetch of its own, whose bytes are kept', async () => {
    const cache = new BlockCache()
    const gone = late(cache, SPACE, 'a', true)
    void gone.fetch.join(signal, () => {}).catch(() => undefined)
    cache.forget(SPACE)
    const again = late(cache, SPACE, 'a')
    expect(again.fetch).not.toBe(gone.fetch)
    await tick()
    again.finish()
    await again.fetch.join(signal, () => {})

    expect(cache.recall(SPACE, 'a')).toEqual(block)
  })

  it('is stopped by a forget of every space too, whatever its partition, and keeps nothing', async () => {
    const cache = new BlockCache()
    const first = late(cache, SPACE, 'a', true)
    const second = late(cache, OTHER, 'a')
    const joined = first.fetch.join(signal, () => {})
    void second.fetch.join(signal, () => {}).catch(() => undefined)
    const before = cache.epoch(OTHER)
    cache.forgetAll()

    await expect(joined).rejects.toThrow(/forgotten/u)
    expect(first.stopped()).toBe(true)
    expect(cache.epoch(OTHER)).toBeGreaterThan(before)
    second.finish()
    await tick()
    expect(cache.recall(OTHER, 'a')).toBeUndefined()
    // A read that asks for the key afterwards starts a fetch of its own.
    expect(late(cache, SPACE, 'a').fetch).not.toBe(first.fetch)
  })

  it('leaves nothing held once the stopped fetch has ended: an ordinary remember for the key is kept', async () => {
    const cache = new BlockCache()
    const gone = late(cache, SPACE, 'a')
    void gone.fetch.join(signal, () => {}).catch(() => undefined)
    cache.forget(SPACE)
    gone.finish()
    await tick()
    expect(cache.recall(SPACE, 'a')).toBeUndefined()

    cache.remember(SPACE, 'a', block)
    expect(cache.recall(SPACE, 'a')).toEqual(block)
  })
})
