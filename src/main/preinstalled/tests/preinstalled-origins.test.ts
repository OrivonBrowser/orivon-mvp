import { describe, expect, it } from 'vitest'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { originOf } from '../../integrations/install-entry-points.js'
import { preinstalledOrigins } from '../listed.js'

describe('the origins the build adds its packets from', () => {
  it('are the origin of each packet the build lists, and no other', () => {
    const origins = preinstalledOrigins()
    expect(origins.size).toBe(PREINSTALLED_PACKETS.length)
    for (const packet of PREINSTALLED_PACKETS) expect(origins.has(originOf(packet))).toBe(true)
    expect(origins.has('https://someone-added-this.example')).toBe(false)
  })

  it('leaves out a packet whose address no site can have', () => {
    expect(preinstalledOrigins([{ name: 'broken', address: 'not an address at all', ids: [], publisher: { kind: 'owner', owner: '0x0' } } as never]).size).toBe(0)
  })
})
