// Who the page step of a load names: the row of an integration that checked the page it serves for its scheme (a typed address is read through the person's rows, and the step says which one is fetching),
// the integration itself when no row checked it, the row that served any other page, and the browser when none did.
import { describe, expect, it } from 'vitest'
import type { InstalledRows } from '../../../resolution/load-order.js'
import type { ServedFrom } from '../../../resolution/providers.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { pageFetcher } from '../server.js'

const NODE = 'https://reader.example#t@t.node'
const GATEWAYS = 'https://reader.example#t@t.gateways'
const installed: InstalledRows = {
  [NODE]: { type: 'ipfs', name: 'Reader', source: "The reader's IPFS node", integration: 'Reader', site: 'reader.example' },
  [GATEWAYS]: { type: 'ipfs', name: 'Reader', source: "The reader's IPFS gateways", integration: 'Reader', site: 'reader.example' }
}
const claim: SchemeClaim = { scheme: 'reader', followsNames: false, by: { row: 'p0123456789ab', name: 'Reader', site: 'reader.example' } }
const checked = (row: string): ServedFrom => ({ source: claim.by.row, checks: 'verified', checkedBy: { id: row, name: 'whatever the walk said' } })

describe('pageFetcher', () => {
  it('names the row of the integration that checked the page, so two rows of one integration are told apart', () => {
    expect(pageFetcher(claim, checked(NODE), installed)).toBe("The reader's IPFS node")
    expect(pageFetcher(claim, checked(GATEWAYS), installed)).toBe("The reader's IPFS gateways")
  })

  it('names the integration, from the site that offered it, when no row checked the page', () => {
    expect(pageFetcher(claim, { source: claim.by.row, checks: 'unchecked' }, installed)).toBe('Reader from reader.example')
    expect(pageFetcher(claim, undefined, installed)).toBe('Reader from reader.example')
  })

  it('names the row that served a page that is no integration\'s scheme page, and the browser when no row did', () => {
    expect(pageFetcher(undefined, { source: NODE, checks: 'verified' }, installed)).toBe("The reader's IPFS node")
    expect(pageFetcher(undefined, undefined, installed)).toBe('Orivon')
  })
})
