// With the switch above 0, a remembered name is served from the early walk at once and proved behind it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rootId } from '../../../resolution/records.js'
import type * as Limits from '../site-limits.js'
import { CID_A, CID_B, P, recordOf, table, world } from './early-walk.test-helpers.js'

vi.mock('../site-limits.js', async (original) => ({ ...await original<typeof Limits>(), SERVE_BEFORE_PROOF_MS: 60_000 }))

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('Sites: serving a remembered name before its proof', () => {
  it('serves at the source’s pace, proves behind, and gives the next page load what the proof found', async () => {
    const w = world()
    const first = table(w).get('a.eth', P, false, true)
    await vi.advanceTimersByTimeAsync(10)
    await first
    w.proof = { records: [recordOf(CID_B)], ms: 3_000, fails: false }
    w.sourceMs = 2_000
    const sites = table(w)
    let served: string | undefined
    void sites.get('a.eth', P, false, true).then((record) => { served = record.site.root === undefined ? undefined : rootId(record.site.root) })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(served).toBe(`cid:${CID_A}`)
    await vi.advanceTimersByTimeAsync(10_000)
    const next = sites.get('a.eth', P, false, true)
    await vi.advanceTimersByTimeAsync(10_000)
    const record = await next
    expect(record.site.root).toEqual({ identity: `cid:${CID_B}` })
  })
})
