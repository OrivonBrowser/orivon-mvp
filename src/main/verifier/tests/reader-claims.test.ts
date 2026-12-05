import { describe, expect, it, vi } from 'vitest'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { UNNAMED_READER } from '../../../protocols/verifier-host/protocol.js'
import type { HostRequest, SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { createRepliedReaders, handleForm, heldToReplied, nameAskedOf } from '../reader-claims.js'

// The host's word of which providers a resolver's reads went through is held to the handles main replied with for the name asked about: a handle main gave no reply for is held as the
// provider nobody can name, which is rated as no provider is.
const HOST = 'site.eth'
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const REAL = 'nreal00000001'
const OTHER = 'nother0000001'
const BEST = 'nbest00000001'
const mountRequest = { kind: 'mount', host: HOST, partition: 'p' } as HostRequest
const outcomeRequest = { kind: 'name-outcome', host: HOST } as HostRequest
const repliedWith = (...handles: string[]) => (name: string): ReadonlySet<string> | undefined => name === HOST ? new Set(handles) : undefined

const outcome = (provedBy?: readonly string[]): NameOutcome => ({ kind: 'address', addresses: ['93.184.216.34'], ...(provedBy === undefined ? {} : { provedBy }) })
const mount = (provedBy: readonly string[] | undefined, via: 'integration' | 'chain' = 'integration'): SiteProvenance => ({
  host: HOST, resolver: 'name-resolver', nameRow: 'r1', root: { kind: 'ipfs', cid: CID },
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
  it('keeps the handles of every reply to a call about a name, and none for a name no reply named a handle for', () => {
    const readers = createRepliedReaders()
    readers.note(HOST, [REAL])
    readers.note(HOST, [OTHER, REAL])
    readers.note('empty.eth', [])
    expect([...(readers.of(HOST) ?? [])]).toEqual([REAL, OTHER])
    expect(readers.of('empty.eth')).toBeUndefined()
    expect(readers.of('never.eth')).toBeUndefined()
  })

  it('forgets everything when the host is gone', () => {
    const readers = createRepliedReaders()
    readers.note(HOST, [REAL])
    readers.clear()
    expect(readers.of(HOST)).toBeUndefined()
  })

  it('keeps a bounded number of names and lets the one asked about longest ago go first', () => {
    const readers = createRepliedReaders()
    for (let at = 0; at < 1100; at++) readers.note(`n${String(at)}.eth`, [REAL])
    expect(readers.of('n0.eth')).toBeUndefined()
    expect(readers.of('n1099.eth')).toBeDefined()
  })
})

describe('nameAskedOf and handleForm', () => {
  it('names the host of a mount, of its provenance and of an outcome, and nothing for another request', () => {
    expect(nameAskedOf(mountRequest)).toBe(HOST)
    expect(nameAskedOf({ kind: 'provenance', host: HOST, partition: 'p' } as HostRequest)).toBe(HOST)
    expect(nameAskedOf(outcomeRequest)).toBe(HOST)
    expect(nameAskedOf({ kind: 'status' })).toBeUndefined()
    expect(nameAskedOf({ kind: 'name-records', name: HOST })).toBeUndefined()
  })

  it('shows the length of a handle and nothing of it', () => {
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
    expect(said).toHaveBeenCalledWith(BEST)
  })

  it('keeps the real reader beside the one it holds, once', () => {
    expect(heldToReplied(outcomeRequest, outcome([REAL, BEST, OTHER]), repliedWith(REAL), () => {})).toEqual(outcome([REAL, UNNAMED_READER]))
  })

  it('holds every handle when main replied with none for the name, or for this name', () => {
    expect(heldToReplied(outcomeRequest, outcome([REAL]), () => undefined, () => {})).toEqual(outcome([UNNAMED_READER]))
    expect(heldToReplied(outcomeRequest, outcome([REAL]), (name) => name === 'other.eth' ? new Set([REAL]) : undefined, () => {})).toEqual(outcome([UNNAMED_READER]))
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
    expect(said).toHaveBeenCalledWith(BEST)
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
    expect(heldToReplied({ kind: 'status' }, state, () => undefined, () => {})).toBe(state)
  })
})
