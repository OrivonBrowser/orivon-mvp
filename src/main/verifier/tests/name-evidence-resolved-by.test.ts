import { describe, expect, it } from 'vitest'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { UNREPLIED_ROW } from '../../../protocols/verifier-host/protocol.js'
import { FORGOTTEN_RESOLVER, UNCHECKED_RESOLVER, chooseNameEvidence, liveNameEvidence, pinnedNameEvidence } from '../name-evidence.js'

// The row of the person's name resolvers that chose a page's record is named in the evidence, so the page can be held to what that resolver is rated at.
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const NOW = 1_790_000_000_000
const ROW = { row: 'https://first.example#first', name: 'First names' }
const rowOf = (handle: string): typeof ROW | undefined => handle === 'r1' ? ROW : undefined

function provenance (overrides: Partial<SiteProvenance> = {}): SiteProvenance {
  return {
    host: 'site.fixturens',
    resolver: 'name-resolver',
    root: { kind: 'ipfs', cid: CID },
    pointers: [{ step: 'contenthash', name: 'site.fixturens', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'integration', provider: 'First names', proven: false } }],
    ddoc: { status: 'met', refusals: [] },
    mountedAt: NOW - 60_000,
    ...overrides
  }
}

describe('the name resolver row the evidence of a mount names', () => {
  it('is the row the handle stands for, with the name the person reads it under', () => {
    expect(liveNameEvidence(provenance({ nameRow: 'r1' }), NOW, {}, false, {}, rowOf).resolvedBy).toEqual(ROW)
  })

  it('is none for a mount no row chose, and for a pin', () => {
    expect(liveNameEvidence(provenance(), NOW, {}, false, {}, rowOf)).not.toHaveProperty('resolvedBy')
    expect(pinnedNameEvidence({ cid: CID, pointersVerified: true } as never, false)).not.toHaveProperty('resolvedBy')
  })

  it('is a row nobody can name when the handle is none of the rows main holds, so the page is not let through as if no resolver chose it', () => {
    expect(liveNameEvidence(provenance({ nameRow: 'r9' }), NOW, {}, false, {}, rowOf).resolvedBy).toEqual({ row: 'r9', name: FORGOTTEN_RESOLVER })
    expect(liveNameEvidence(provenance({ nameRow: 'r1' }), NOW).resolvedBy).toEqual({ row: 'r1', name: FORGOTTEN_RESOLVER })
  })

  it('is the row nobody can check when the mount names the row main holds for a mount it could not tie to a reply, and no row of the list takes that name from it', () => {
    expect(liveNameEvidence(provenance({ nameRow: UNREPLIED_ROW }), NOW, {}, false, {}, () => ROW).resolvedBy).toEqual({ row: UNREPLIED_ROW, name: UNCHECKED_RESOLVER })
  })

  it('is carried by the evidence chosen from a live mount, and by none of the pin\'s', () => {
    const pinned = { cid: CID, pointersVerified: true, block: 5 } as never
    expect(chooseNameEvidence(undefined, false, provenance({ nameRow: 'r1' }), 'x', NOW, false, {}, false, {}, rowOf).resolvedBy).toEqual(ROW)
    expect(chooseNameEvidence(pinned, true, provenance({ nameRow: 'r1' }), 'x', NOW, false, {}, false, {}, rowOf)).not.toHaveProperty('resolvedBy')
  })
})
