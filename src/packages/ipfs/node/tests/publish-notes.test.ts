// What the node page counts of the calls it answers in the publish and address groups, and what it says of them to the package's main side: each call once, by how it ended, in the closed words, and nothing a call carried.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { createPublishSection } from '../../main/node-report/publish-section.js'
import { createAnnounced } from '../announce.js'
import type { AnnounceDeps } from '../announce.js'
import { createPublishNotes } from '../publish-notes.js'
import type { PublishOps } from '../publish.js'
import type { SiteNames } from '../site-names.js'
import { packageSections } from '../../../../main/diagnostics/package-sections.js'
import { clearReportSections } from '../../../../main/diagnostics/package-sections.js'

const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const signal = new AbortController().signal
const coded = (code: string) => (words: string): Error => Object.assign(new Error(words), { code })
const context = (extra: Partial<IntegrationCallContext> = {}): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal, partition: 'a'.repeat(43), ...extra } as unknown as IntegrationCallContext)

function rig (over: Partial<AnnounceDeps> = {}) {
  const notes = createPublishNotes({ kept: () => 2, load: () => 77 })
  const node = { run: async () => ({ ok: false as const, failure: 'unavailable' as const, reason: '' }), addresses: async () => { throw new Error('no') } } as unknown as PublishOps
  const deps: AnnounceDeps = {
    node, names: {} as SiteNames, keeps: { pins: async () => ({ ok: true as const, pins: [{ cid: ROOT }] }) }, notes,
    announcing: () => true, relaySet: () => false, portOpens: () => false, mapping: () => ({ state: 'off' }), settled: () => true, yes: async () => {}, changed: () => {},
    refusal: coded('invalid'), limit: coded('limit'), unavailable: coded('unavailable'), unsent: coded('unavailable'), ...over
  }
  return { notes, fns: createAnnounced(deps).IPFS_0_3 }
}
const ended = async (run: () => Promise<unknown>): Promise<void> => { try { await run() } catch { /* counted */ } }
const group = (notes: ReturnType<typeof createPublishNotes>, name: string) => notes.reports().find((report) => report['pub.group'] === name)

describe('the counts of the node page\'s publish and address calls', () => {
  it('counts each call once by how it ended, under the closed words', async () => {
    const { notes, fns } = rig()
    await ended(async () => await fns.provide!(context(), 'not a content id'))
    await ended(async () => await fns.provide!(context(), ROOT))
    await ended(async () => await fns.keyCreate!(context(), 'not a label!'))
    await ended(async () => await fns.provide!(context(), ROOT))
    expect(group(notes, 'announces')).toMatchObject({ 'pub.invalid': 1, 'pub.no-way': 2 })
    expect(group(notes, 'keys')).toMatchObject({ 'pub.invalid': 1 })
    expect(group(notes, 'names')).toBeUndefined()
  })

  it('counts a call that answers a value as ok, a folder that was not announced and a node that did not answer by their own words', async () => {
    const { notes, fns } = rig({ node: { run: async () => ({ ok: false as const, failure: 'not-found' as const, reason: '' }) } as unknown as PublishOps })
    expect(await fns.unprovide!(context(), ROOT)).toBe(false)
    expect(group(notes, 'withdrawals')).toMatchObject({ 'pub.not-announced': 1 })
    expect(await fns.keys!(context({ partition: undefined } as never))).toEqual([])
    const broken = rig({ node: { run: async () => { throw new Error('socket') } } as unknown as PublishOps })
    await ended(async () => await broken.fns.unprovide!(context(), ROOT))
    expect(group(broken.notes, 'withdrawals')).toMatchObject({ 'pub.failed': 1 })
  })

  it('says nothing a call carried: the reports hold group words, outcome words and whole counts only', async () => {
    const { notes, fns } = rig()
    await ended(async () => await fns.provide!(context(), ROOT))
    for (const report of notes.reports()) for (const [name, value] of Object.entries(report)) {
      expect(name).toMatch(/^pub\.[a-z-]+$/)
      expect(JSON.stringify(value)).not.toContain(ROOT)
    }
    expect(notes.reports().at(-1)).toEqual({ 'pub.state': 'now', 'pub.reach': 'unknown', 'pub.reason': 'none', 'pub.kept': 2 })
  })
})

describe('the package\'s section of the report', () => {
  it('adds up the loads of the page and states the sum under the words it declares', () => {
    clearReportSections()
    const section = createPublishSection()
    expect(section.install('ipfs')).toBe(true)
    const first = { 'pub.group': 'announces', 'pub.page': 5, 'pub.ok': 2, 'pub.invalid': 1 }
    expect(section.take(first)).toBe(true)
    expect(section.take({ 'pub.group': 'announces', 'pub.page': 6, 'pub.ok': 1 })).toBe(true)
    expect(section.take({ 'pub.state': 'now', 'pub.reach': 'direct', 'pub.reason': 'none', 'pub.kept': 3 })).toBe(true)
    expect(packageSections().ipfs).toEqual({ reach: 'direct', reason: 'none', kept: 3, announces: { ok: 3, invalid: 1 }, withdrawals: {}, lists: {}, keys: {}, names: {}, puts: {} })
    clearReportSections()
  })

  it('tells whoever listens only when the count of announces that ended well grew, whatever load of the page said it', () => {
    const section = createPublishSection()
    let heard = 0
    const stop = section.onAnnounced(() => { heard += 1 })
    section.take({ 'pub.group': 'announces', 'pub.page': 5, 'pub.invalid': 1 })
    section.take({ 'pub.group': 'withdrawals', 'pub.page': 5, 'pub.ok': 1 })
    section.take({ 'pub.state': 'now', 'pub.reach': 'direct', 'pub.reason': 'none', 'pub.kept': 3 })
    expect(heard).toBe(0)
    section.take({ 'pub.group': 'announces', 'pub.page': 5, 'pub.ok': 1 })
    section.take({ 'pub.group': 'announces', 'pub.page': 5, 'pub.ok': 1 })
    expect(heard).toBe(1)
    // A later load counts from none: its first announce is one more than the sum so far.
    section.take({ 'pub.group': 'announces', 'pub.page': 6, 'pub.ok': 1 })
    expect(heard).toBe(2)
    stop()
    section.take({ 'pub.group': 'announces', 'pub.page': 6, 'pub.ok': 2 })
    expect(heard).toBe(2)
  })

  it('keeps two loads of the page that report in turn apart: each counts its own, and a report adds only what its own load changed', () => {
    const section = createPublishSection()
    let heard = 0
    section.onAnnounced(() => { heard += 1 })
    section.take({ 'pub.group': 'announces', 'pub.page': 5, 'pub.ok': 2 })
    section.take({ 'pub.group': 'announces', 'pub.page': 6, 'pub.ok': 1 })
    expect(heard).toBe(2)
    // The first load reports again, as a window's registration that shares the page does: the sum is what each load counted, and nothing is told for a report that changed no count.
    section.take({ 'pub.group': 'announces', 'pub.page': 5, 'pub.ok': 2 })
    section.take({ 'pub.group': 'announces', 'pub.page': 6, 'pub.ok': 1 })
    section.take({ 'pub.group': 'announces', 'pub.page': 5, 'pub.ok': 2 })
    expect(heard).toBe(2)
    expect(section.read()).toMatchObject({ announces: { ok: 3 } })
    section.take({ 'pub.group': 'announces', 'pub.page': 6, 'pub.ok': 2 })
    expect(heard).toBe(3)
    expect(section.read()).toMatchObject({ announces: { ok: 4 } })
  })

  it('leaves a report of a group, an outcome or a reach that is not a closed word unread, and one that is not about publishing to the settings', () => {
    const section = createPublishSection()
    expect(section.take({ 'pub.group': 'a content id', 'pub.page': 5, 'pub.ok': 1 })).toBe(true)
    expect(section.take({ 'pub.state': 'now', 'pub.reach': 'somewhere', 'pub.reason': 'none', 'pub.kept': 1 })).toBe(true)
    expect(section.read()).toMatchObject({ reach: 'unknown', announces: {} })
    expect(section.take({ keepAnnounced: true, mapping: 'off' })).toBe(false)
  })
})
