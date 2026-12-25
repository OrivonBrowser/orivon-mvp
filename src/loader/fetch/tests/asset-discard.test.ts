import { describe, expect, it } from 'vitest'
import { fetchAssetToStaging } from '../asset.js'
import { ByteBudget } from '../budget.js'
import type { Fetch } from '../budget.js'
import { ORIGIN, memoryStorage, stubFetch, utf8 } from '../../tests/test-helpers.js'

// The byte budget bounds the disk too: a file that is not kept does not stay in the staging area.

const URL_ = `${ORIGIN}/a.bin`

/** Answers with some bytes and then a broken connection, `breaks` times; the whole file after that. */
function breaking (breaks: number): Fetch {
  const whole = stubFetch({ [URL_]: { body: utf8('whole') } })
  let attempt = 0
  return async (url, pinned, signal) => {
    if (attempt++ >= breaks) return await whole(url, pinned, signal)
    let sent = false
    const body = new ReadableStream<Uint8Array>({
      pull (controller) {
        if (sent) controller.error(new TypeError('network changed'))
        else controller.enqueue(utf8('par'))
        sent = true
      }
    }, { highWaterMark: 0 })
    return { ok: true, status: 200, url, body, arrayBuffer: async () => new ArrayBuffer(0) }
  }
}

async function stage (fetchFn: Fetch): Promise<number> {
  const storage = memoryStorage()
  await fetchAssetToStaging({ fetchFn, canonicalOrigin: ORIGIN, pinnedAddresses: [], storage, budget: new ByteBudget(100), assetCap: 100, bundleSignal: new AbortController().signal, retryBackoffMs: [1, 1] }, 'a.bin')
  return storage.staged.size
}

describe('a staged file that is not kept', () => {
  it('is removed when the download breaks off and is tried again', async () => {
    expect(await stage(breaking(1))).toBe(1)
  })

  it('is removed when every attempt breaks off', async () => {
    expect(await stage(breaking(9))).toBe(0)
  })
})
