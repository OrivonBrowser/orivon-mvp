// The words of a row an installed integration brought, held apart from the browser's own: the integration is named with the site that offered it, and a built-in row,
// a row nobody worded and an id nobody brought have none.
import { describe, expect, it } from 'vitest'
import { GENERIC_YES, ROW_WORDS } from '../resolution/load-order.js'
import type { InstalledRows } from '../resolution/load-order.js'
import { installedSaysOf, yesReasonOf } from '../row-says.js'
import { EARLIER_IPFS_WORDS } from '../resolution/tests/earlier-ipfs-rows.test-helpers.js'

const ROW = 'https://third.example#reader@arw'
const installed: InstalledRows = {
  [ROW]: { type: 'arw', name: 'Reader', site: 'third.example', source: 'Arweave', note: 'verified', offer: 'Load it', yes: 'you said so' },
  'https://quiet.example#quiet@magnet': { type: 'magnet', name: 'Quiet' },
  'https://own.example#own@ethfs': { type: 'ethfs', name: 'Own', note: 'checked' }
}

describe('what an installed row says of itself', () => {
  it('names the integration with its site, and keeps its note and offer apart', () => {
    expect(installedSaysOf(ROW, installed)).toEqual({ integration: 'Reader from third.example', note: 'verified', offer: 'Load it' })
  })

  it('names an integration with no site by its name alone', () => {
    expect(installedSaysOf('https://own.example#own@ethfs', installed)).toEqual({ integration: 'Own', note: 'checked' })
  })

  it('says nothing for a built-in row, a row no integration worded and an id no integration brought', () => {
    expect(installedSaysOf('ipfs-node', installed)).toBeUndefined()
    expect(installedSaysOf('https://quiet.example#quiet@magnet', installed)).toBeUndefined()
    expect(installedSaysOf('https://nowhere.example#x', installed)).toBeUndefined()
    expect(installedSaysOf(ROW, undefined)).toBeUndefined()
  })

  it('never reads an installed entry that borrows a built-in row\'s id as an installed row', () => {
    expect(installedSaysOf('ipfs-node', { 'ipfs-node': { type: 'ipfs', name: 'Fake', note: 'verified' } })).toBeUndefined()
  })
})

describe('the reason a load names for a row the person said yes to', () => {
  it('is the integration\'s yes, attributed and quoted', () => {
    expect(yesReasonOf(ROW, installed)).toBe('Reader from third.example says: "you said so"')
  })

  it('is the browser\'s own line when the integration worded no yes', () => {
    expect(yesReasonOf('https://own.example#own@ethfs', installed)).toBe(GENERIC_YES)
    expect(yesReasonOf('https://quiet.example#quiet@magnet', installed)).toBe(GENERIC_YES)
  })

  it('is a built-in row\'s own yes, whatever an installed entry says under its id', () => {
    expect(yesReasonOf('ipfs-gateways', undefined)).toBe(EARLIER_IPFS_WORDS['ipfs-gateways'].yes)
    expect(yesReasonOf('ipfs-gateways', { 'ipfs-gateways': { type: 'ipfs', name: 'Fake', note: 'verified', yes: 'fake' } })).toBe(EARLIER_IPFS_WORDS['ipfs-gateways'].yes)
  })
})
