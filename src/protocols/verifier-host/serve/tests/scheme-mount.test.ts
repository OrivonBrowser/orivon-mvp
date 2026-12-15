// The hold on a claimed host whose site holds grants given while its files were checked: where the scheme is read through its protocol's rows it waits for the mount, and a page a row checked
// against its address is not held while main says that row's word counts, while one nothing checked, and one a reader the person's providers rate too low checked, are.
import { describe, expect, it, vi } from 'vitest'
import { NO_PROGRESS } from '../../../resolution/progress.js'
import type { MountedSite } from '../../../resolution/providers.js'
import { SourceHeld } from '../../../resolution/records.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { schemeHold, schemeRecord, wordLiftsHold } from '../scheme-mount.js'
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

  it('is lifted by a page a row checked against its address whose word counts, and thrown for a page nothing checked', () => {
    const checked = siteOf({ source: 'x', checks: 'verified', checkedBy: { id: 'ipfs.node', name: 'the node' } } as MountedSite['servedFrom'])
    expect(schemeRecord(checked, at, 1, NO_PROGRESS, held, true).site.servedFrom).toMatchObject({ checks: 'verified', checkedBy: { id: 'ipfs.node' } })
    expect(() => schemeRecord(siteOf(), at, 1, NO_PROGRESS, held, true)).toThrow(held)
    expect(() => schemeRecord(siteOf({ source: 'x', checks: 'verified' } as MountedSite['servedFrom']), at, 1, NO_PROGRESS, held, true)).toThrow(held)
    expect(schemeRecord(siteOf(), at, 1, NO_PROGRESS).site.servedFrom).toMatchObject({ checks: 'unchecked' })
  })

  it('is thrown for a page a row checked whose word does not count, saying so, and by default', () => {
    const checked = siteOf({ source: 'x', checks: 'verified', checkedBy: { id: 'ipfs.node', name: 'the node' } } as MountedSite['servedFrom'])
    for (const word of [false, undefined]) {
      const thrown = (() => { try { schemeRecord(checked, at, 1, NO_PROGRESS, held, word) } catch (error) { return error } })()
      expect(thrown).toBeInstanceOf(SourceHeld)
      expect(thrown).toMatchObject({ row: held.row, server: held.server })
      expect((thrown as Error).message).toContain('rated too low to count')
    }
    // The same page with no hold on is mounted whatever its reader is rated: the word only decides whether a hold is lifted.
    expect(schemeRecord(checked, at, 1, NO_PROGRESS, undefined, false).site.servedFrom).toMatchObject({ checks: 'verified', checkedBy: { id: 'ipfs.node' } })
  })
})

describe('whether the word of the row that checked a claimed scheme\'s page lifts its hold', () => {
  const held = schemeHold(at, ['https']) as SourceHeld
  const checked = siteOf({ source: 'x', checks: 'verified', checkedBy: { id: 'ipfs.node', name: 'the node' } } as MountedSite['servedFrom'])
  const signal = new AbortController().signal

  it('asks main about the row that checked the page, and lifts only on a yes', async () => {
    const counts = vi.fn(async (row: string) => row === 'ipfs.node')
    expect(await wordLiftsHold(held, checked, counts, signal)).toBe(true)
    expect(counts).toHaveBeenCalledTimes(1)
    expect(counts).toHaveBeenCalledWith('ipfs.node', signal)
    expect(await wordLiftsHold(held, checked, async () => false, signal)).toBe(false)
  })

  it('asks no one when no hold is on, when the page was checked by no row, and when the host cannot ask', async () => {
    const counts = vi.fn(async () => true)
    expect(await wordLiftsHold(undefined, checked, counts, signal)).toBe(false)
    expect(await wordLiftsHold(held, siteOf(), counts, signal)).toBe(false)
    expect(await wordLiftsHold(held, siteOf({ source: 'x', checks: 'unchecked', keyedBy: { id: 'ipfs.node', name: 'the node' } } as MountedSite['servedFrom']), counts, signal)).toBe(false)
    expect(await wordLiftsHold(held, siteOf({ source: 'x', checks: 'verified' } as MountedSite['servedFrom']), counts, signal)).toBe(false)
    expect(counts).not.toHaveBeenCalled()
    expect(await wordLiftsHold(held, checked, undefined, signal)).toBe(false)
  })
})
