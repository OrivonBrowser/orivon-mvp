// A read of a Swarm feed mounts nothing that is kept, and still names the principal it is for, so it counts against that principal's share of mounts.

import { describe, expect, it, vi } from 'vitest'
import type { SiteRecord } from '../serve/sites.js'
import type { SiteSource } from '../serve/site-source.js'
import { swarmFeedGet } from '../feed-reads.js'
import type { HostRequest } from '../protocol.js'
import { referenceCid } from '../../swarm/reference.js'

const REFERENCE = 'ab'.repeat(32)
const PARTITION = 'code:app.example'

describe('a read of a Swarm feed for a principal\'s code', () => {
  it('mounts in no partition and names the principal as the share the mount counts against', async () => {
    const get = vi.fn(async () => ({ site: { pointers: [] } } as unknown as SiteRecord))
    const sites: SiteSource = { get }
    const request: Extract<HostRequest, { kind: 'swarm-feed-get' }> = { kind: 'swarm-feed-get', reference: REFERENCE, partition: PARTITION, maxBytes: 100 }
    expect(await swarmFeedGet(request, sites)).toMatchObject({ ok: false, failure: 'refused' })
    expect(get).toHaveBeenCalledTimes(1)
    const [host, partition, route, retry, fresh, choice, lane, share] = get.mock.calls[0] as unknown as unknown[]
    expect(host).toBe(`${referenceCid(REFERENCE)}.bzz.orivon`)
    expect(partition).toBeUndefined()
    expect([route, retry, fresh, choice, lane]).toEqual([undefined, false, false, undefined, undefined])
    expect(share).toBe(PARTITION)
  })
})
