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
    // A second load that counts one more start: added to the first's it stays at the largest whole number, so nothing is lost to the sum.
    section.take({ 'read.group': 'block', 'read.page': huge - 1, 'read.started': 1 })
    section.take({ ...state, 'pub.kept': huge, 'pub.roots': huge, 'pub.names': huge })
    const section2 = stated()
    expect(section2, 'the section is not left out').toBeDefined()
    expect(keysIn(section2)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(Buffer.byteLength(JSON.stringify(section2))).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    expect(section2?.['holds']).toEqual({ any: true, roots: huge, names: huge, keys: 'sealed' })
    expect(section2?.['way']).toBeDefined()
  })

  it('states every count of the reads beside the calls while they fit within the limits', () => {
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

  it('leaves out the counts that are fewest first, whether a call or a read counted them, when a run counted more than the section has room for', () => {
    const { section, stated } = installed()
    section.take({ ...state })
    // Every group of calls and of reads ends in every way, each count different: a read counted once and a call counted twice are the fewest.
    const given = new Map<string, number>()
    let next = 3
    for (const group of PUBLISH_GROUPS) {
      const report: Record<string, string | number> = { 'pub.group': group, 'pub.page': 1 }
      for (const outcome of PUBLISH_OUTCOMES) {
        const count = group === 'puts' && outcome === 'ok' ? 2 : next++
        given.set(`${group}.${outcome}`, count)
        report[`pub.${outcome}`] = count
      }
      section.take(report)
    }
    for (const group of READ_GROUPS) {
      const report: Record<string, string | number> = { 'read.group': group, 'read.page': 1 }
      for (const ending of READ_ENDINGS) {
        const count = group === 'block' && ending === 'started' ? 1 : next++
        given.set(`reads.${group}.${ending}`, count)
        report[`read.${ending}`] = count
      }
      section.take(report)
    }
    const section2 = stated()
    expect(section2, 'the section is not left out').toBeDefined()
    expect(keysIn(section2)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(Buffer.byteLength(JSON.stringify(section2))).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    const present = new Map<string, number>()
    for (const group of PUBLISH_GROUPS) for (const [outcome, count] of Object.entries((section2?.[group] ?? {}) as Record<string, number>)) present.set(`${group}.${outcome}`, count)
    const reads = (section2?.['reads'] ?? {}) as Record<string, Record<string, number>>
    for (const group of READ_GROUPS) for (const [ending, count] of Object.entries(reads[group] ?? {})) present.set(`reads.${group}.${ending}`, count)
    for (const [key, count] of present) expect(given.get(key), `${key} is stated as it was counted`).toBe(count)
    const left = [...given].filter(([key]) => !present.has(key)).map(([, count]) => count)
    expect(left.length, 'more was counted than a section holds, so counts were left out').toBeGreaterThan(2)
    expect(left, 'the read counted once and the call counted twice go first').toEqual(expect.arrayContaining([1, 2]))
    expect(Math.max(...left), 'every count that is stated is larger than every count left out').toBeLessThan(Math.min(...present.values()))
    expect(section2?.['holds']).toEqual({ any: true, roots: 1, names: 1, keys: 'sealed' })
    expect(section2?.['way']).toBeDefined()
  })
})
