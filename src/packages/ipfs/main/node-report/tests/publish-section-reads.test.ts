// The IPFS package's section of the bug report states how the node's reads of a block, of the providers of a content id and of the signed record of a name ended, beside the publish and address groups, within the limits of a section.
import { afterEach, describe, expect, it } from 'vitest'
import { SECTION_LIMITS, clearReportSections, packageSections } from '../../../../../main/diagnostics/package-sections.js'
import { PUBLISH_GROUPS, PUBLISH_OUTCOMES, READ_ENDINGS, READ_GROUPS } from '../../../publish-report.js'
import { createPublishSection } from '../publish-section.js'

afterEach(() => { clearReportSections() })

const keysIn = (value: unknown): number => typeof value === 'object' && value !== null ? Object.values(value).reduce<number>((sum, entry) => sum + 1 + keysIn(entry), 0) : 0
const huge = Number.MAX_SAFE_INTEGER
const state = { 'pub.state': 'now', 'pub.reach': 'direct', 'pub.reason': 'none', 'pub.kept': 1, 'pub.held': 1, 'pub.keys': 'sealed', 'pub.roots': 1, 'pub.names': 1, 'pub.pending-sites': 1, 'pub.pending-spaces': 1 }

function installed () {
  const section = createPublishSection()
  section.install('ipfs')
  return { section, stated: (): Record<string, unknown> | undefined => packageSections().ipfs as Record<string, unknown> | undefined }
}

describe('the reads of the node, in the package\'s section of the report', () => {
  it('states none until a read was counted, then each kind that was under reads, each ending that has a count', () => {
    const { section, stated } = installed()
    section.take(state)
    expect(Object.keys(stated() ?? {})).not.toContain('reads')
    expect(section.take({ 'read.group': 'block', 'read.page': 1, 'read.started': 3, 'read.answered': 2, 'read.not-found': 1 })).toBe(true)
    expect(stated()?.['reads']).toEqual({ block: { started: 3, answered: 2, 'not-found': 1 } })
    section.take({ 'read.group': 'nameRecord', 'read.page': 1, 'read.started': 1, 'read.limit': 1 })
    expect(stated()?.['reads']).toEqual({ block: { started: 3, answered: 2, 'not-found': 1 }, nameRecord: { started: 1, limit: 1 } })
  })

  it('adds up the loads of the page, each counted from none, and takes a load\'s later report in place of its earlier one', () => {
    const { section, stated } = installed()
    section.take({ 'read.group': 'providers', 'read.page': 1, 'read.started': 2, 'read.answered': 1, 'read.limit': 1 })
    section.take({ 'read.group': 'providers', 'read.page': 2, 'read.started': 4, 'read.answered': 4 })
    section.take({ 'read.group': 'providers', 'read.page': 1, 'read.started': 3, 'read.answered': 2, 'read.limit': 1 })
    expect((stated()?.['reads'] as Record<string, unknown>)['providers']).toEqual({ started: 7, answered: 6, limit: 1 })
  })

  it('takes a report of reads whose kind is not a closed one as read and states nothing of it, and counts only the endings it knows', () => {
    const { section, stated } = installed()
    expect(section.take({ 'read.group': 'ipfs://bafy.example', 'read.started': 9 })).toBe(true)
    expect(section.take({ 'read.group': 'block', 'read.page': 1, 'read.started': 1, 'read.somewhere.eth': 5, 'read.answered': -1 })).toBe(true)
    expect(stated()?.['reads']).toEqual({ block: { started: 1 } })
    expect(JSON.stringify(stated())).not.toMatch(/somewhere|bafy/)
  })

  it('states the section whole when every kind of read counted every ending and every publish group every outcome, all at the largest counts: the fewest counts are left out, in the reads as in the calls', () => {
    const { section, stated } = installed()
    section.follow({ relaySet: () => true, portOpens: () => true })
    for (const group of PUBLISH_GROUPS) section.take({ 'pub.group': group, 'pub.page': huge, ...Object.fromEntries(PUBLISH_OUTCOMES.map((outcome) => [`pub.${outcome}`, huge])) })
    for (const group of READ_GROUPS) section.take({ 'read.group': group, 'read.page': huge, ...Object.fromEntries(READ_ENDINGS.map((ending) => [`read.${ending}`, huge])) })
    // The one count that is the fewest of all, among the reads.
    section.take({ 'read.group': 'block', 'read.page': huge - 1, 'read.started': 1 })
    section.take({ ...state, 'pub.kept': huge, 'pub.roots': huge, 'pub.names': huge })
    const section2 = stated()
    expect(section2, 'the section is not left out').toBeDefined()
    expect(keysIn(section2)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(Buffer.byteLength(JSON.stringify(section2))).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    expect(section2?.['holds']).toEqual({ any: true, roots: huge, names: huge, keys: 'sealed' })
    expect(section2?.['way']).toBeDefined()
  })

  it('leaves the reads that counted fewest out first, so what the calls counted stays while there is room', () => {
    const { section, stated } = installed()
    section.take({ ...state })
    section.take({ 'pub.group': 'puts', 'pub.page': 1, 'pub.ok': 50, 'pub.stale': 50 })
    for (const group of READ_GROUPS) section.take({ 'read.group': group, 'read.page': 1, ...Object.fromEntries(READ_ENDINGS.map((ending, index) => [`read.${ending}`, 1 + index])) })
    const section2 = stated()
    expect(keysIn(section2)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(section2?.['puts']).toEqual({ ok: 50, stale: 50 })
    const reads = section2?.['reads'] as Record<string, Record<string, number>>
    for (const group of READ_GROUPS) for (const ending of READ_ENDINGS) expect(reads[group]?.[ending]).toBe(READ_ENDINGS.indexOf(ending) + 1)
  })
})
