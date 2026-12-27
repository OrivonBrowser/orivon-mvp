// A page an integration serves is never held back: the record of a claimed scheme's mount says what the row or the rows it was read through say of the bytes, whatever any provider rates them.
import { describe, expect, it } from 'vitest'
import { NO_PROGRESS } from '../../../resolution/progress.js'
import type { MountedSite } from '../../../resolution/providers.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { schemeRecord } from '../scheme-mount.js'
import type { SchemeHost } from '../scheme-mount.js'

const claim: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789abcdef', name: 'A protocol integration' } } as SchemeClaim
const at: SchemeHost = { scheme: 'fixproto', name: 'hello', claim }
const siteOf = (servedFrom?: MountedSite['servedFrom']): MountedSite => ({ gatherer: 'row', root: undefined, pointers: [], ...(servedFrom === undefined ? {} : { servedFrom }) }) as unknown as MountedSite
const node = { id: 'ipfs.node', name: 'the node' }
const recorded = (servedFrom?: MountedSite['servedFrom']) => schemeRecord(siteOf(servedFrom), at, 1, NO_PROGRESS).site.servedFrom

describe('the record of a claimed scheme\'s page', () => {
  it('names the row that checked the page against its address', () => {
    expect(recorded({ source: 'x', checks: 'verified', checkedBy: node } as MountedSite['servedFrom'])).toMatchObject({ source: claim.by.row, checks: 'verified', checkedBy: node })
  })

  it('names the row that read the key an address names, the page still unchecked', () => {
    expect(recorded({ source: 'x', checks: 'unchecked', keyedBy: node } as MountedSite['servedFrom'])).toMatchObject({ source: claim.by.row, checks: 'unchecked', keyedBy: node })
  })

  it('takes no word of verified from a mount that names no row, and none from a mount that says nothing', () => {
    expect(recorded({ source: 'x', checks: 'verified' } as MountedSite['servedFrom'])).toEqual({ source: claim.by.row, checks: 'unchecked' })
    expect(recorded()).toEqual({ source: claim.by.row, checks: 'unchecked' })
  })
})
