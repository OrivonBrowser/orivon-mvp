import { describe, expect, it } from 'vitest'
import { MAX_PANEL_FOLDERS, publishedStatus } from '../published-status.js'
import type { PublishedSource } from '../published-status.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
const SHORT = `${CID.slice(0, 8)}...${CID.slice(-6)}`

function source (overrides: Partial<PublishedSource> = {}): PublishedSource {
  return {
    folders: async () => [{ cid: CID, announced: 'yes' }],
    service: async () => 'pins.example',
    states: async (cids) => new Map(cids.map((cid) => [cid, { state: 'pinned' as const }])),
    ...overrides
  }
}

describe('what a site\'s panel says of the folders it published', () => {
  it('lists each folder by its short content id, with whether it is announced and what the service holds', async () => {
    expect(await publishedStatus('https://a.example', source({
      folders: async () => [{ cid: CID, announced: 'yes' }, { cid: OTHER, announced: 'pending' }],
      states: async () => new Map([[CID, { state: 'pinned' as const }], [OTHER, { state: 'failed' as const, reason: 'the service says the account has no funds left' }]])
    }))).toEqual({
      service: 'pins.example',
      folders: [
        { folder: SHORT, announced: 'yes', pin: 'pinned' },
        { folder: `${OTHER.slice(0, 8)}...${OTHER.slice(-6)}`, announced: 'pending', pin: 'failed', reason: 'the service says the account has no funds left' }
      ]
    })
  })

  it('names no service and asks none when none is set', async () => {
    let asked = false
    const status = await publishedStatus('https://a.example', source({ service: async () => undefined, states: async () => { asked = true; return new Map() } }))
    expect(status).toEqual({ folders: [{ folder: SHORT, announced: 'yes', pin: 'none' }] })
    expect(asked).toBe(false)
  })

  it('has no block for a site that published nothing, or whose folders cannot be listed now', async () => {
    expect(await publishedStatus('https://a.example', source({ folders: async () => [] }))).toBeUndefined()
    expect(await publishedStatus('https://a.example', source({ folders: async () => undefined }))).toBeUndefined()
    expect(await publishedStatus('https://a.example', source({ folders: async () => { throw new Error('the node is off') } }))).toBeUndefined()
  })

  it('reads no more folders than a panel lists', async () => {
    const many = Array.from({ length: MAX_PANEL_FOLDERS + 5 }, (_, index) => ({ cid: `${CID.slice(0, -4)}${String(index).padStart(4, '0')}`, announced: 'no' as const }))
    const status = await publishedStatus('https://a.example', source({ folders: async () => many }))
    expect(status?.folders).toHaveLength(MAX_PANEL_FOLDERS)
  })
})
