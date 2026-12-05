// The words of a row an installed integration brought, held apart from the browser's own: the integration is named with the site that offered it, and a built-in row,
// a row nobody worded and an id nobody brought have none.
import { describe, expect, it } from 'vitest'
import { GENERIC_YES, ROW_WORDS } from '../resolution/load-order.js'
import type { InstalledRows } from '../resolution/load-order.js'
import { installedSaysOf, yesReasonOf } from '../row-says.js'
import { GATEWAYS_ROW, IPFS_DECLARATION, IPFS_DECLARATION_ID, IPFS_RECORD } from '../../packages/ipfs/integration/declaration.js'

const ROW = 'https://third.example#reader@arw'
/** The words the IPFS package's declaration gives its gateways row, as an installed row carries them. */
const GATEWAYS = `https://ipfs.orivon.eth#${IPFS_DECLARATION_ID}@${IPFS_RECORD}.${GATEWAYS_ROW}`
const declared = IPFS_DECLARATION.type === 'protocol' ? IPFS_DECLARATION.loadRows?.find((row) => row.id === GATEWAYS_ROW) : undefined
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

  it('says nothing for a built-in row, a row no integration worded and an id no integration brought, an earlier build\'s id for a row that is an integration\'s now included', () => {
    expect(installedSaysOf('swarm-node', installed)).toBeUndefined()
    expect(installedSaysOf('ipfs-node', installed)).toBeUndefined()
    expect(installedSaysOf('https://quiet.example#quiet@magnet', installed)).toBeUndefined()
    expect(installedSaysOf('https://nowhere.example#x', installed)).toBeUndefined()
    expect(installedSaysOf(ROW, undefined)).toBeUndefined()
  })

  it('never reads an installed entry that borrows a built-in row\'s id as an installed row', () => {
    expect(installedSaysOf('swarm-node', { 'swarm-node': { type: 'bzz', name: 'Fake', note: 'verified' } })).toBeUndefined()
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
    expect(yesReasonOf('https', undefined)).toBe(ROW_WORDS.https.yes)
    expect(yesReasonOf('https', { https: { type: 'https', name: 'Fake', note: 'verified', yes: 'fake' } })).toBe(ROW_WORDS.https.yes)
  })

  it('is the yes the IPFS package\'s declaration words for its gateways row, attributed to the integration and quoted, as for any installed row', () => {
    expect(declared?.yes).toBe('you loaded this page through public gateways after your node could not serve it')
    const rows: InstalledRows = { [GATEWAYS]: { type: 'ipfs', name: 'IPFS', site: 'ipfs.orivon.eth', source: declared?.source ?? '', note: declared?.note ?? '', yes: declared?.yes ?? '' } }
    expect(yesReasonOf(GATEWAYS, rows)).toBe('IPFS from ipfs.orivon.eth says: "you loaded this page through public gateways after your node could not serve it"')
    expect(installedSaysOf(GATEWAYS, rows)).toEqual({ integration: 'IPFS from ipfs.orivon.eth', note: 'verified; gateways see what you read' })
  })
})
