import { describe, expect, it } from 'vitest'
import { DELEGATED_ROUTERS } from '../../node/config.js'
import { IPFS_DECLARATION, LOOKUP_SERVICE_HOSTS } from '../declaration.js'

describe('the words under the node\'s rows on the Loading page', () => {
  const note = (id: string): string => IPFS_DECLARATION.loadRows?.find((each) => each.id === id)?.note ?? ''

  it('never tells the person that nobody else learns which sites the node opens, and names who does: the peers and the lookup services', () => {
    expect(note('node')).toMatch(/^verified/)
    expect(note('node')).not.toMatch(/nobody/i)
    expect(note('node')).toMatch(/IPFS peers/)
    expect(note('node')).toMatch(/lookup services/)
  })

  it('names the lookup services the node asks, the same two its arguments carry', () => {
    expect(LOOKUP_SERVICE_HOSTS).toEqual(DELEGATED_ROUTERS.map((address) => new URL(address).hostname))
    for (const host of LOOKUP_SERVICE_HOSTS) expect(note('node')).toContain(host)
  })

  it('says under the gateways row that the gateways see which sites are opened', () => {
    expect(note('gateways')).toMatch(/gateways see which sites you open/)
  })
})
