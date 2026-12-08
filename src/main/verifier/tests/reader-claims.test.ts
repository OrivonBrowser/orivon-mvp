import { describe, expect, it, vi } from 'vitest'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { UNNAMED_READER, UNREPLIED_ROW } from '../../../protocols/verifier-host/protocol.js'
import type { HostRequest, SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { MAX_REPLIED_NAMES, createRepliedReaders, creditsUnaskedRow, handleForm, heldToReplied, nameAskedOf } from '../reader-claims.js'
import type { RepliedClaims, Unreplied } from '../reader-claims.js'

// The host's word of which providers a resolver's reads went through is held to the handles main replied with for the name asked about: a handle main gave no reply for is held as the
// provider nobody can name, which is rated as no provider is.
const HOST = 'site.eth'
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const REAL = 'nreal00000001'
const OTHER = 'nother0000001'
const BEST = 'nbest00000001'
const mountRequest = { kind: 'mount', host: HOST, partition: 'p' } as HostRequest
const outcomeRequest = { kind: 'name-outcome', host: HOST } as HostRequest
const ROW = 'r1'
const repliedWith = (...handles: string[]): RepliedClaims => ({ of: (name, row) => name === HOST && (row === undefined || row === ROW) ? new Set(handles) : undefined, bounded: () => false })
const NONE: RepliedClaims = { of: () => undefined, bounded: () => false }
const NONE_BOUNDED: RepliedClaims = { of: () => undefined, bounded: () => true }

const outcome = (provedBy?: readonly string[]): NameOutcome => ({ kind: 'address', addresses: ['93.184.216.34'], ...(provedBy === undefined ? {} : { provedBy }) })
const mount = (provedBy: readonly string[] | undefined, via: 'integration' | 'chain' = 'integration'): SiteProvenance => ({
  host: HOST, resolver: 'name-resolver', nameRow: ROW, root: { kind: 'ipfs', cid: CID },
  pointers: [{
    step: 'contenthash', name: HOST, pointer: { kind: 'ipfs', cid: CID },
    provenance: via === 'chain' ? { via: 'chain', block: 9, offchain: false, answeredBy: { id: BEST, provider: 'Node', proven: false } } : { via: 'integration', provider: 'ENS', proven: true, ...(provedBy === undefined ? {} : { provedBy }) }
  }],
  ddoc: { status: 'met', refusals: [] }, mountedAt: 1
})
const providedBy = (value: SiteProvenance): readonly string[] | undefined => {
  const step = value.pointers[0]
  return step?.step === 'contenthash' && step.provenance.via === 'integration' ? step.provenance.provedBy : undefined
}

describe('createRepliedReaders', () => {
  it('keeps the handles of every reply to a call about a name over a row, the row alone for a reply that named none, and nothing for a name no reply was made for', () => {
    const readers = createRepliedReaders()
    readers.note(HOST, ROW, [REAL])
    readers.note(HOST, ROW, [OTHER, REAL])
    readers.note('empty.eth', ROW, [])
    expect([...(readers.of(HOST, ROW) ?? [])]).toEqual([REAL, OTHER])
    expect([...(readers.of('empty.eth', ROW) ?? ['none'])]).toEqual([])
    expect(readers.of('never.eth', ROW)).toBeUndefined()
  })

  it('keeps each row apart: the handles one row was replied with are none of another row\'s', () => {
    const readers = createRepliedReaders()
    readers.note(HOST, 'rowA', [REAL])
    readers.note(HOST, 'rowB', [])
    expect([...(readers.of(HOST, 'rowA') ?? [])]).toEqual([REAL])
    expect([...(readers.of(HOST, 'rowB') ?? ['none'])]).toEqual([])
    expect(readers.of(HOST, 'rowC')).toBeUndefined()
  })

  it('gives, for no row, the handles of every row that answered the name', () => {
    const readers = createRepliedReaders()
    readers.note(HOST, 'rowA', [REAL])
    readers.note(HOST, 'rowB', [OTHER])
    expect([...(readers.of(HOST) ?? [])].sort()).toEqual([OTHER, REAL].sort())
    expect(readers.of('never.eth')).toBeUndefined()
  })

  it('forgets everything when the host is gone', () => {
    const readers = createRepliedReaders()
    readers.note(HOST, ROW, [REAL])
    readers.clear()
    expect(readers.of(HOST, ROW)).toBeUndefined()
  })

  it('keeps a bounded number of names and lets the one asked about longest ago go first, and says the bound was reached once it was', () => {
    const readers = createRepliedReaders()
    for (let at = 0; at < MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, ROW, [REAL])
    expect(readers.bounded()).toBe(false)
    expect(readers.of('n0.eth', ROW)).toBeDefined()
    for (let at = MAX_REPLIED_NAMES; at < 1100; at++) readers.note(`n${String(at)}.eth`, ROW, [REAL])
    expect(readers.of('n0.eth', ROW)).toBeUndefined()
    expect(readers.of('n1099.eth', ROW)).toBeDefined()
    expect(readers.bounded()).toBe(true)
    readers.clear()
    expect(readers.bounded()).toBe(false)
  })
})

describe('nameAskedOf and handleForm', () => {
  it('names the host of a mount, of its provenance and of an outcome, and nothing for another request', () => {
    expect(nameAskedOf(mountRequest)).toBe(HOST)
    expect(nameAskedOf({ kind: 'provenance', host: HOST, partition: 'p' } as HostRequest)).toBe(HOST)
    expect(nameAskedOf(outcomeRequest)).toBe(HOST)
    expect(nameAskedOf({ kind: 'eth-rpc', method: 'eth_chainId', params: [], deadlineMs: 1000 })).toBeUndefined()
    expect(nameAskedOf({ kind: 'name-records', name: HOST })).toBeUndefined()
  })

  it('shows the length of a handle and its first letter, nothing more', () => {
    expect(handleForm(REAL)).toBe('nxxxxxxxxxxxx')
    expect(handleForm(REAL)).not.toContain('real')
  })
})

describe('what the host names as the providers an address answer was proved through', () => {
  it('keeps a handle main replied with, and returns the same outcome', () => {
    const said = vi.fn()
    const outcomeOf = outcome([REAL])
    expect(heldToReplied(outcomeRequest, outcomeOf, repliedWith(REAL), said)).toBe(outcomeOf)
    expect(said).not.toHaveBeenCalled()
  })

  it('holds a handle main gave no reply for, the best-rated node main issued among them, as the provider nobody can name', () => {
    const said = vi.fn()
    expect(heldToReplied(outcomeRequest, outcome([BEST]), repliedWith(REAL), said)).toEqual(outcome([UNNAMED_READER]))
    expect(said).toHaveBeenCalledWith({ kind: 'handle', handle: BEST, bounded: false })
  })

  it('keeps the real reader beside the one it holds, once', () => {
    expect(heldToReplied(outcomeRequest, outcome([REAL, BEST, OTHER]), repliedWith(REAL), () => {})).toEqual(outcome([REAL, UNNAMED_READER]))
  })

  it('holds every handle when main replied with none for the name, or for this name', () => {
    expect(heldToReplied(outcomeRequest, outcome([REAL]), NONE, () => {})).toEqual(outcome([UNNAMED_READER]))
    expect(heldToReplied(outcomeRequest, outcome([REAL]), { of: (name) => name === 'other.eth' ? new Set([REAL]) : undefined, bounded: () => false }, () => {})).toEqual(outcome([UNNAMED_READER]))
  })

  it('leaves an answer that names none, and an outcome that is no address, as they are', () => {
    const said = vi.fn()
    for (const value of [outcome(), { kind: 'content' }, { kind: 'stop', reason: 'not-found' }] as const) expect(heldToReplied(outcomeRequest, value, repliedWith(REAL), said)).toBe(value)
    expect(said).not.toHaveBeenCalled()
  })
})

describe('what the host names as the providers a record was proved through', () => {
  it('keeps the providers main replied with, and returns the same mount', () => {
    const said = vi.fn()
    const site = mount([REAL])
    expect(heldToReplied(mountRequest, site, repliedWith(REAL), said)).toBe(site)
    expect(said).not.toHaveBeenCalled()
  })

  it('holds a provider main gave no reply for as the provider nobody can name, and says which', () => {
    const said = vi.fn()
    const held = heldToReplied(mountRequest, mount([BEST]), repliedWith(REAL), said)
    expect(providedBy(held)).toEqual([UNNAMED_READER])
    expect(said).toHaveBeenCalledWith({ kind: 'handle', handle: BEST, bounded: false })
  })

  it('holds the provenance a host gives the same way, and passes on none', () => {
    expect(providedBy(heldToReplied({ kind: 'provenance', host: HOST, partition: 'p' } as HostRequest, mount([BEST]), repliedWith(REAL), () => {}))).toEqual([UNNAMED_READER])
    expect(heldToReplied({ kind: 'provenance', host: HOST, partition: 'p' } as HostRequest, null, repliedWith(REAL), () => {})).toBeNull()
  })

  it('leaves a record that names none, and one a node answered, as they are', () => {
    const said = vi.fn()
    for (const site of [mount(undefined), mount(undefined, 'chain')]) expect(heldToReplied(mountRequest, site, repliedWith(REAL), said)).toBe(site)
    expect(said).not.toHaveBeenCalled()
  })

  it('leaves the reply of a request that names no host as it is', () => {
    const state = { state: 'off' }
    expect(heldToReplied({ kind: 'eth-rpc', method: 'eth_chainId', params: [], deadlineMs: 1000 }, state, NONE, () => {})).toBe(state)
  })
})

describe('the row a record says chose it', () => {
  const said = (): { readonly told: Unreplied[], readonly say: (what: Unreplied) => void } => { const told: Unreplied[] = []; return { told, say: (what) => { told.push(what) } } }
  const noRow = (provedBy: readonly string[] | undefined): SiteProvenance => { const { nameRow: _row, ...rest } = mount(provedBy); return rest }
  const claims = (): ReturnType<typeof createRepliedReaders> => { const readers = createRepliedReaders(); readers.note(HOST, 'rowA', [REAL]); readers.note(HOST, 'rowB', []); return readers }

  it('holds the record of a mount that names no row to the provider nobody can name, whether or not it names a provider, and says so', () => {
    for (const given of [[REAL], undefined]) {
      const { told, say } = said()
      const held = heldToReplied(mountRequest, noRow(given), claims(), say)
      expect(providedBy(held)).toEqual([UNNAMED_READER])
      expect(told).toEqual([{ kind: 'row', bounded: false }])
    }
  })

  it('holds the record of a mount that names a row main gave no reply for on this name, the best-rated node main issued among them', () => {
    const { told, say } = said()
    const held = heldToReplied(mountRequest, { ...mount([BEST]), nameRow: 'rowC' }, claims(), say)
    expect(providedBy(held)).toEqual([UNNAMED_READER])
    expect(told).toEqual([{ kind: 'row', bounded: false }])
  })

  it('does not let the handles one row was replied with vouch for the record of another row of the same name', () => {
    const { told, say } = said()
    const held = heldToReplied(mountRequest, { ...mount([REAL]), nameRow: 'rowB' }, claims(), say)
    expect(providedBy(held)).toEqual([UNNAMED_READER])
    expect(told).toEqual([{ kind: 'handle', handle: REAL, bounded: false }])
    const own = heldToReplied(mountRequest, { ...mount([REAL]), nameRow: 'rowA' }, claims(), said().say)
    expect(providedBy(own)).toEqual([REAL])
  })

  it('names the row nobody can check on a mount held for its row once main has forgotten names, so the page is held at Level 1 whichever row the host named', () => {
    const flooded = (): ReturnType<typeof createRepliedReaders> => {
      const readers = createRepliedReaders()
      for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, ROW, [REAL])
      return readers
    }
    for (const nameRow of ['rowC', ROW] as const) {
      const held = heldToReplied(mountRequest, { ...mount([REAL]), nameRow }, flooded(), () => {})
      expect(held.nameRow).toBe(UNREPLIED_ROW)
      expect(providedBy(held)).toEqual([UNNAMED_READER])
    }
    const { nameRow: _row, ...unnamed } = mount([REAL])
    expect(heldToReplied<SiteProvenance>(mountRequest, unnamed, flooded(), () => {}).nameRow).toBe(UNREPLIED_ROW)
  })

  it('keeps the row of a mount held while main has forgotten no name, of one main replied for, and of a record no integration gave', () => {
    expect(heldToReplied(mountRequest, { ...mount([REAL]), nameRow: 'rowC' }, claims(), () => {}).nameRow).toBe('rowC')
    expect(heldToReplied(mountRequest, { ...mount([REAL]), nameRow: 'rowA' }, claims(), () => {}).nameRow).toBe('rowA')
    const chain = { ...mount(undefined, 'chain'), nameRow: 'rowC' }
    expect(heldToReplied(mountRequest, chain, NONE_BOUNDED, () => {})).toBe(chain)
  })

  it('keeps a record of a row that answered with none named, which the evidence reads as one no node proved', () => {
    const { told, say } = said()
    const site = { ...mount(undefined), nameRow: 'rowB' }
    expect(heldToReplied(mountRequest, site, claims(), say)).toBe(site)
    expect(told).toEqual([])
  })

  it('leaves a record that a node answered as it is, whichever row the mount names', () => {
    const site = noRow(undefined)
    const chain = { ...site, pointers: mount(undefined, 'chain').pointers }
    expect(heldToReplied(mountRequest, chain, NONE, () => {})).toBe(chain)
  })
})

describe('a claim held because main keeps the replies of a bounded number of names', () => {
  const bounded = (): ReturnType<typeof createRepliedReaders> => {
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, ROW, [REAL])
    return readers
  }

  it('is told as the bound, not as a handle the host named, for a handle and for a row of a name main has forgotten', () => {
    const told: Unreplied[] = []
    const say = (what: Unreplied): void => { told.push(what) }
    heldToReplied(mountRequest, mount([REAL]), bounded(), say)
    heldToReplied(outcomeRequest, outcome([REAL]), bounded(), say)
    expect(told).toEqual([{ kind: 'row', bounded: true }, { kind: 'handle', handle: REAL, bounded: true }])
  })

  it('is told as a handle the host named when main still holds the name and not the handle', () => {
    const told: Unreplied[] = []
    const readers = bounded()
    readers.note(HOST, ROW, [OTHER])
    heldToReplied(mountRequest, mount([REAL]), readers, (what) => { told.push(what) })
    expect(told).toEqual([{ kind: 'handle', handle: REAL, bounded: false }])
  })
})

describe('a mount whose row main did not ask about the name, while main holds every reply it gave', () => {
  const claims = (): ReturnType<typeof createRepliedReaders> => { const readers = createRepliedReaders(); readers.note(HOST, 'rowA', [REAL]); return readers }
  const noRow = (): SiteProvenance => { const { nameRow: _row, ...rest } = mount([REAL]); return rest }

  it('is refused when it names no row, and when it names a row main gave no reply for on this name: the page would be held to no row, above a row rated lower', () => {
    expect(creditsUnaskedRow(mountRequest, noRow(), claims())).toBe(true)
    expect(creditsUnaskedRow(mountRequest, { ...mount([REAL]), nameRow: 'rowC' }, claims())).toBe(true)
    expect(creditsUnaskedRow({ kind: 'provenance', host: HOST, partition: 'p' } as HostRequest, noRow(), claims())).toBe(true)
  })

  it('is refused whether or not it names a provider, since the row alone says whose rating the page is held to', () => {
    expect(creditsUnaskedRow(mountRequest, noRow(), NONE)).toBe(true)
    expect(creditsUnaskedRow(mountRequest, { ...mount(undefined), nameRow: 'rowC' }, claims())).toBe(true)
  })

  it('is not refused when it names a row main replied for, even one that named no provider', () => {
    expect(creditsUnaskedRow(mountRequest, { ...mount([REAL]), nameRow: 'rowA' }, claims())).toBe(false)
    const quiet = createRepliedReaders()
    quiet.note(HOST, 'rowB', [])
    expect(creditsUnaskedRow(mountRequest, { ...mount(undefined), nameRow: 'rowB' }, quiet)).toBe(false)
  })

  it('is refused when it names no row whatever main has forgotten, since an honest host always names the row and the host can make main forget names on its own', () => {
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, ROW, [REAL])
    expect(readers.bounded()).toBe(true)
    expect(creditsUnaskedRow(mountRequest, noRow(), readers)).toBe(true)
    expect(creditsUnaskedRow(mountRequest, noRow(), NONE_BOUNDED)).toBe(true)
  })

  it('is refused, once main has forgotten names, when it names a row main gave no reply for on a name main still holds: eviction drops a whole name, so that name was not forgotten', () => {
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, ROW, [REAL])
    readers.note(HOST, 'rowA', [REAL])
    expect(readers.bounded()).toBe(true)
    expect(readers.of(HOST)).toBeDefined()
    expect(creditsUnaskedRow(mountRequest, { ...mount([REAL]), nameRow: 'rowC' }, readers)).toBe(true)
    expect(creditsUnaskedRow(mountRequest, { ...mount([REAL]), nameRow: 'rowA' }, readers)).toBe(false)
  })

  it('is not refused, once main has forgotten names, when it names a row for a name main holds nothing for: the name may be one it forgot, and the mount is held lower instead', () => {
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, ROW, [REAL])
    expect(readers.of(HOST)).toBeUndefined()
    expect(creditsUnaskedRow(mountRequest, { ...mount([REAL]), nameRow: 'rowC' }, readers)).toBe(false)
  })

  it('is not refused for a record no integration gave, for no mount, for an address outcome or for another reply', () => {
    const chain = { ...noRow(), pointers: mount(undefined, 'chain').pointers }
    expect(creditsUnaskedRow(mountRequest, chain, NONE)).toBe(false)
    expect(creditsUnaskedRow({ kind: 'provenance', host: HOST, partition: 'p' } as HostRequest, null, NONE)).toBe(false)
    expect(creditsUnaskedRow(outcomeRequest, outcome([REAL]), NONE)).toBe(false)
    expect(creditsUnaskedRow({ kind: 'eth-rpc', method: 'eth_chainId', params: [], deadlineMs: 1000 }, { state: 'off' }, NONE)).toBe(false)
  })
})
