// The hold on a claimed host whose site holds grants given while its files were checked: where the scheme is read through its protocol's rows it waits for the mount, and a page a row checked
// against its address is not held, while one nothing checked is.
import { describe, expect, it } from 'vitest'
import { NO_PROGRESS } from '../../../resolution/progress.js'
import type { MountedSite } from '../../../resolution/providers.js'
import { SourceHeld } from '../../../resolution/records.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { schemeHold, schemeRecord } from '../scheme-mount.js'
import type { SchemeHost } from '../scheme-mount.js'

const claim: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789abcdef', name: 'A protocol integration' } } as SchemeClaim
const at: SchemeHost = { scheme: 'fixproto', name: 'hello', claim }
const siteOf = (servedFrom?: MountedSite['servedFrom']): MountedSite => ({ gatherer: 'row', root: undefined, pointers: [], ...(servedFrom === undefined ? {} : { servedFrom }) }) as unknown as MountedSite

describe('the hold on a claimed scheme\'s page', () => {
  const held = schemeHold(at, ['https']) as SourceHeld

  it('is made only for a page whose site holds grants nobody confirmed over https', () => {
    expect(held).toBeInstanceOf(SourceHeld)
    expect(schemeHold(at, [])).toBeUndefined()
    expect(schemeHold(at, undefined)).toBeUndefined()
  })

  it('is lifted by a page a row checked against its address, and thrown for a page nothing checked', () => {
    const checked = siteOf({ source: 'x', checks: 'verified', checkedBy: { id: 'ipfs.node', name: 'the node' } } as MountedSite['servedFrom'])
    expect(schemeRecord(checked, at, 1, NO_PROGRESS, held).site.servedFrom).toMatchObject({ checks: 'verified', checkedBy: { id: 'ipfs.node' } })
    expect(() => schemeRecord(siteOf(), at, 1, NO_PROGRESS, held)).toThrow(held)
    expect(() => schemeRecord(siteOf({ source: 'x', checks: 'verified' } as MountedSite['servedFrom']), at, 1, NO_PROGRESS, held)).toThrow(held)
    expect(schemeRecord(siteOf(), at, 1, NO_PROGRESS).site.servedFrom).toMatchObject({ checks: 'unchecked' })
  })
})
