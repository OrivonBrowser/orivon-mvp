// A host under a scheme an integration claims is mounted through that scheme's row and kept as any mount is; a change of the claim forgets what the earlier row served.
import { describe, expect, it } from 'vitest'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { ResolutionError, SourceHeld } from '../../../resolution/records.js'
import type { MountedSite } from '../../../resolution/providers.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { hostIsUnder } from '../scheme-mount.js'
import type { SchemeMounter, WordCounts } from '../scheme-mount.js'
import { Sites } from '../sites.js'

const CLAIM: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const site = (): MountedSite => ({ gatherer: 'p0123456789ab', root: { identity: 'fixproto:hello' }, pointers: [], open: async () => { throw new Error('not read here') }, ddoc: () => ({ status: 'unchecked', refusals: [] }) })

function harness (mount?: SchemeMounter['mount'], claim: SchemeClaim = CLAIM, readerCounts?: WordCounts, through?: SchemeMounter['through']) {
  const mounted: string[] = []
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [] })])
  registry.addresses.claimSchemes([claim])
  const mounter: SchemeMounter = { mount: mount ?? (async (scheme, name) => { mounted.push(`${scheme}:${name}`); return site() }), ...(through === undefined ? {} : { through }) }
  const sites = new Sites(registry, Date.now, 5_000, undefined, undefined, undefined, undefined, undefined, undefined, undefined, mounter, undefined, undefined, readerCounts)
  return { sites, mounted, registry }
}

/** A page the row `READER` checked against the address the name is, as the walk of a typed address says it: the reader that hashes every block of its content. */
const READER = 'p0123456789ab'
const checkedSite = (): MountedSite => ({ ...site(), servedFrom: { source: 'ignored', checks: 'verified', checkedBy: { id: READER, name: 'Fixture Protocol' } } })
const HOLD = { crossCheck: false, holdUnchecked: ['https'] } as const

describe('a host under a scheme an integration claims', () => {
  it('is mounted through the row of the scheme, as unchecked content its row served, and not resolved as a name', async () => {
    const { sites, mounted } = harness()
    const record = await sites.get('hello.fixproto.orivon', 'https://page.example')
    expect(mounted).toEqual(['fixproto:hello'])
    expect(record.site.servedFrom).toEqual({ source: 'p0123456789ab', checks: 'unchecked' })
    expect(record.resolver).toBe('p0123456789ab')
    expect(record.site.root).toEqual({ identity: 'fixproto:hello' })
    expect([record.candidates, record.recordTypes]).toEqual([[], []])
  })

  it('is kept for the partition that mounted it and mounted again for another', async () => {
    const { sites, mounted } = harness()
    await sites.get('hello.fixproto.orivon', 'https://a.example')
    await sites.get('hello.fixproto.orivon', 'https://a.example')
    await sites.get('hello.fixproto.orivon', 'https://b.example')
    expect(mounted).toEqual(['fixproto:hello', 'fixproto:hello'])
  })

  it('remembers a failure for a moment, and hands the mount the signal the mount deadline can abort', async () => {
    let calls = 0
    let given: AbortSignal | undefined
    const { sites } = harness(async (_scheme, _name, _partition, signal) => { calls++; given = signal; throw new ResolutionError('not-found', 'nothing there') })
    await expect(sites.get('hello.fixproto.orivon', 'https://a.example')).rejects.toMatchObject({ failure: 'not-found' })
    await expect(sites.get('hello.fixproto.orivon', 'https://a.example')).rejects.toMatchObject({ failure: 'not-found' })
    expect(calls).toBe(1)
    expect(given).toBeInstanceOf(AbortSignal)
  })

  it('is mounted again once the mounts of its scheme are forgotten, which is what a change of the claim does', async () => {
    const { sites, mounted } = harness()
    await sites.get('hello.fixproto.orivon', 'https://a.example')
    expect(sites.forgetWhere((host) => hostIsUnder(host, new Set(['other'])))).toBe(0)
    expect(sites.forgetWhere((host) => hostIsUnder(host, new Set(['fixproto'])))).toBe(1)
    await sites.get('hello.fixproto.orivon', 'https://a.example')
    expect(mounted).toHaveLength(2)
  })

  it('is kept apart for each row of the claim, so what one row mounted is never served as the next row\'s, forgotten or not', async () => {
    const { sites, mounted, registry } = harness()
    await sites.get('hello.fixproto.orivon', 'https://a.example')
    registry.addresses.claimSchemes([{ ...CLAIM, by: { row: 'pbbbbbbbbbbbb', name: 'Second Protocol' } }])
    const next = await sites.get('hello.fixproto.orivon', 'https://a.example')
    expect(mounted).toEqual(['fixproto:hello', 'fixproto:hello'])
    expect(next.site.servedFrom).toEqual({ source: 'pbbbbbbbbbbbb', checks: 'unchecked' })
  })

  it('is mounted as any host is when the table has no way to ask a row, which finds no resolver for it', async () => {
    const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [] })])
    registry.addresses.claimSchemes([CLAIM])
    await expect(new Sites(registry).get('hello.fixproto.orivon', 'https://a.example')).rejects.toMatchObject({ failure: 'not-found' })
  })
})

describe('a host under a scheme an integration claims, held for a broad grant not confirmed', () => {
  it('is held before the row is asked, naming the integration where the server is', async () => {
    const { sites, mounted } = harness()
    const held = await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, { crossCheck: false, holdUnchecked: ['https'] }).catch((error: unknown) => error)
    expect(held).toBeInstanceOf(SourceHeld)
    expect(held).toMatchObject({ row: 'p0123456789ab', server: 'Fixture Protocol' })
    expect(mounted).toEqual([])
  })

  it('names an integration a site offered from that site, in the words of the hold and where the server is', async () => {
    const { sites } = harness(undefined, { ...CLAIM, by: { ...CLAIM.by, name: 'Orivon', site: 'evil.example' } })
    const held = await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, { crossCheck: false, holdUnchecked: ['https'] }).catch((error: unknown) => error)
    expect(held).toMatchObject({ server: 'Orivon from evil.example' })
    expect((held as Error).message).toContain('and Orivon from evil.example serves bytes nothing checks')
  })

  it.each([[undefined], [[]], [['http']], [['node']]] as const)('is mounted when the hold is %j, which no broad grant over https asks for', async (holdUnchecked) => {
    const { sites, mounted } = harness()
    await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, { crossCheck: false, ...(holdUnchecked === undefined ? {} : { holdUnchecked }) })
    expect(mounted).toEqual(['fixproto:hello'])
  })

  it('is mounted once the hold is lifted, apart from the mount that was held', async () => {
    const { sites, mounted } = harness()
    await expect(sites.get('hello.fixproto.orivon', 'https://a.example', false, false, { crossCheck: false, holdUnchecked: ['https'] })).rejects.toBeInstanceOf(SourceHeld)
    await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, { crossCheck: false })
    expect(mounted).toEqual(['fixproto:hello'])
  })
})

describe('a host under a scheme an integration claims, whose page a row checked, held for a broad grant not confirmed', () => {
  /** The scheme is read through its protocol's rows (`through`), whose walk says a row checked the page against its address. */
  const checkedThrough = (mounted: string[] = []): SchemeMounter['through'] => async (scheme, name) => { mounted.push(`${scheme}:${name}`); return checkedSite() }

  it('is mounted when main says the word of the row that checked it counts', async () => {
    const asked: string[] = []
    const { sites } = harness(undefined, CLAIM, async (row) => { asked.push(row); return true }, checkedThrough())
    const record = await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, HOLD)
    expect(record.site.servedFrom).toMatchObject({ checks: 'verified', checkedBy: { id: READER } })
    expect(asked).toEqual([READER])
  })

  it('stays held, saying why, when main says the word of the row that checked it does not count', async () => {
    const mounted: string[] = []
    const { sites } = harness(undefined, CLAIM, async () => false, checkedThrough(mounted))
    const held = await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, HOLD).catch((error: unknown) => error)
    expect(held).toBeInstanceOf(SourceHeld)
    expect(held).toMatchObject({ row: 'p0123456789ab', server: 'Fixture Protocol' })
    expect((held as Error).message).toContain('rated too low to count')
    expect(mounted).toEqual(['fixproto:hello'])
  })

  it('stays held when the table has no way to ask main', async () => {
    const { sites } = harness(undefined, CLAIM, undefined, checkedThrough())
    await expect(sites.get('hello.fixproto.orivon', 'https://a.example', false, false, HOLD)).rejects.toBeInstanceOf(SourceHeld)
  })

  it('asks main nothing when no hold is on, and mounts the page whatever its reader is rated', async () => {
    const asked: string[] = []
    const { sites } = harness(undefined, CLAIM, async (row) => { asked.push(row); return false }, checkedThrough())
    const record = await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, { crossCheck: false })
    expect(record.site.servedFrom).toMatchObject({ checks: 'verified' })
    expect(asked).toEqual([])
  })

  it('asks main once for the mount the hold is made for, and not for the mount of the same page with no hold', async () => {
    const asked: string[] = []
    const { sites } = harness(undefined, CLAIM, async (row) => { asked.push(row); return true }, checkedThrough())
    await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, { crossCheck: false })
    await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, HOLD)
    await sites.get('hello.fixproto.orivon', 'https://a.example', false, false, HOLD)
    expect(asked).toEqual([READER])
  })
})

describe('hostIsUnder', () => {
  it('holds for the endpoint of a scheme and the hosts of its names, and for nothing else', () => {
    const schemes = new Set(['fixproto'])
    expect(['fixproto.orivon', 'hello.fixproto.orivon', 'HELLO.FIXPROTO.ORIVON'].map((host) => hostIsUnder(host, schemes))).toEqual([true, true, true])
    expect(['a.b.fixproto.orivon', 'hello.other.orivon', 'fixproto.example', 'fixproto', 'hello.fixproto.orivon.evil.example'].map((host) => hostIsUnder(host, schemes))).toEqual([false, false, false, false, false])
  })
})
