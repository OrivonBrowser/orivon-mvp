// A load on a tunnel looks a DNS name up only when some row that would read what it names may be asked for that load: every row refused is a load that serves nothing.
import { describe, expect, it } from 'vitest'
import { NODE_NOT_TUNNELLED } from '../integration-source.js'
import { lookupRefusal } from '../tunnel-reads.js'

const ON = { tunnelSitesReadIntegrations: { nym: true } }
const NODE = { reachesNode: true } as const

describe('the refusal of a lookup for a load on a tunnel', () => {
  it('is none off a tunnel, and none when there is no row to refuse', () => {
    expect(lookupRefusal({}, undefined, [NODE])).toBeUndefined()
    expect(lookupRefusal({}, 'nym', [])).toBeUndefined()
  })

  it('is none while some row may be asked, though another reaches a node the tunnel does not carry', () => {
    expect(lookupRefusal(ON, 'nym', [NODE, {}])).toBeUndefined()
  })

  it('is the refusal of the rows when every one of them is refused', () => {
    expect(lookupRefusal(ON, 'nym', [NODE, NODE])?.message).toBe(NODE_NOT_TUNNELLED)
    expect(lookupRefusal({}, 'nym', [{}])).toMatchObject({ failure: 'unavailable' })
  })
})
