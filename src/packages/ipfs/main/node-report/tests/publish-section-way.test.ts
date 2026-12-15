import { afterEach, describe, expect, it } from 'vitest'
import { SECTION_LIMITS, clearReportSections, packageSections } from '../../../../../main/diagnostics/package-sections.js'
import { PUNCH_FAILURES } from '../../../../../protocols/ipfs-node/reach.js'
import { MAPPING_WORDS, VIA_WORDS } from '../../../node-report.js'
import { KEY_WORDS, PUBLISH_GROUPS, PUBLISH_OUTCOMES, REACH_WORDS, REASON_WORDS } from '../../../publish-report.js'
import { SECTION_WORDS, createPublishSection } from '../publish-section.js'

afterEach(() => { clearReportSections() })

const keysIn = (value: unknown): number => typeof value === 'object' && value !== null ? Object.values(value).reduce<number>((sum, entry) => sum + 1 + keysIn(entry), 0) : 0

describe('the way to reach this computer, in the package\'s section of the report', () => {
  it('states the relay and the router\'s grant as the browser reads them, and where the router stands as the page said it', () => {
    const section = createPublishSection()
    section.install('ipfs')
    let grant = true
    section.follow({ relaySet: () => false, portOpens: () => grant })
    expect(packageSections().ipfs?.['way']).toEqual({ relay: 'none', port: 'on', mapping: 'off', via: 'none', fellBack: 'none' })
    section.reached({ mapping: { state: 'mapped', port: 51234 }, via: 'port', fellBack: 'none' })
    section.follow({ relaySet: () => true, portOpens: () => grant })
    grant = false
    expect(packageSections().ipfs?.['way']).toEqual({ relay: 'set', port: 'off', mapping: 'mapped', via: 'port', fellBack: 'none' })
  })

  it('states no port while the grant is withdrawn, and the port again once it is given back', () => {
    const section = createPublishSection()
    section.install('ipfs')
    let held = false
    section.follow({ relaySet: () => false, portOpens: () => held })
    expect((packageSections().ipfs?.['way'] as Record<string, unknown>)['port']).toBe('off')
    held = true
    expect((packageSections().ipfs?.['way'] as Record<string, unknown>)['port']).toBe('on')
  })

  it('states a way of none, off and none when nothing says otherwise, and when what it reads from throws', () => {
    const section = createPublishSection()
    section.install('ipfs')
    expect(packageSections().ipfs?.['way']).toEqual({ relay: 'none', port: 'off', mapping: 'off', via: 'none', fellBack: 'none' })
    section.follow({ relaySet: () => { throw new Error('no settings') }, portOpens: () => { throw new Error('no broker') } })
    expect(packageSections().ipfs?.['way']).toEqual({ relay: 'none', port: 'off', mapping: 'off', via: 'none', fellBack: 'none' })
  })

  it('holds every word and count at once within the limits of a section, and declares every word it states', () => {
    const section = createPublishSection()
    section.install('ipfs')
    section.follow({ relaySet: () => true, portOpens: () => true })
    for (const mapping of MAPPING_WORDS) for (const via of VIA_WORDS) for (const fellBack of [...PUNCH_FAILURES, 'none'] as const) {
      section.reached({ mapping: mapping === 'mapped' ? { state: 'mapped', port: 1 } : { state: mapping }, via, fellBack })
      expect(packageSections().ipfs, `${mapping} ${via} ${fellBack}`).toBeDefined()
    }
    // Every outcome in one group and one in each other, with the largest counts: every word the section declares is stated once.
    const [first, ...others] = PUBLISH_GROUPS
    const huge = Number.MAX_SAFE_INTEGER
    section.take({ 'pub.group': first, 'pub.page': huge, ...Object.fromEntries(PUBLISH_OUTCOMES.map((outcome) => [`pub.${outcome}`, huge])) })
    for (const group of others) section.take({ 'pub.group': group, 'pub.page': huge, 'pub.ok': huge })
    section.take({ 'pub.state': 'now', 'pub.reach': REACH_WORDS[0], 'pub.reason': REASON_WORDS[0], 'pub.kept': huge, 'pub.held': 1, 'pub.keys': KEY_WORDS[0], 'pub.roots': huge, 'pub.names': huge, 'pub.pending-sites': huge, 'pub.pending-spaces': huge })
    const stated = packageSections().ipfs
    expect(stated, 'the section is not left out').toBeDefined()
    expect(keysIn(stated)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(Buffer.byteLength(JSON.stringify(stated))).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    expect(SECTION_WORDS.every((word) => /^[A-Za-z0-9_-]{1,32}$/.test(word))).toBe(true)
  })

  it('leaves a group no call ended in out, so it takes no key, and leaves room for the counts of at least forty calls beside its fixed part', () => {
    const section = createPublishSection()
    section.install('ipfs')
    section.follow({ relaySet: () => true, portOpens: () => true })
    section.take({ 'pub.state': 'now', 'pub.reach': 'direct', 'pub.reason': 'none', 'pub.kept': 1, 'pub.held': 1, 'pub.keys': 'sealed', 'pub.roots': 1, 'pub.names': 1, 'pub.pending-sites': 1, 'pub.pending-spaces': 1 })
    expect(Object.keys(packageSections().ipfs ?? {}), 'no group is stated before a call ended in it').toEqual(['reach', 'reason', 'kept', 'holds', 'owes', 'way'])
    const fixed = keysIn(packageSections().ipfs)
    expect(SECTION_LIMITS.keys - fixed).toBeGreaterThanOrEqual(40)
    section.take({ 'pub.group': 'puts', 'pub.page': 1, 'pub.ok': 3 })
    expect(Object.keys(packageSections().ipfs ?? {})).toContain('puts')
    expect(Object.keys(packageSections().ipfs ?? {})).not.toContain('lists')
  })

  it('states the section whole when every group counted every ending at the largest counts: the way and the state are stated, and the counts of the fewest calls are the ones left out', () => {
    const section = createPublishSection()
    section.install('ipfs')
    section.follow({ relaySet: () => true, portOpens: () => true })
    section.reached({ mapping: { state: 'not-public' }, via: 'punch', fellBack: 'no-public-relay' })
    const huge = Number.MAX_SAFE_INTEGER
    const [last, ...fullGroups] = [...PUBLISH_GROUPS].reverse()
    for (const group of fullGroups) section.take({ 'pub.group': group, 'pub.page': huge, ...Object.fromEntries(PUBLISH_OUTCOMES.map((outcome) => [`pub.${outcome}`, huge])) })
    // One count that is the fewest of all, in a group of its own.
    section.take({ 'pub.group': last as string, 'pub.page': huge, 'pub.ok': 1 })
    section.take({ 'pub.state': 'now', 'pub.reach': 'unreachable', 'pub.reason': 'no-port-mapping', 'pub.kept': huge, 'pub.held': 1, 'pub.keys': 'unknown', 'pub.roots': huge, 'pub.names': huge, 'pub.pending-sites': huge, 'pub.pending-spaces': huge })
    const stated = packageSections().ipfs
    expect(stated, 'the section is not left out').toBeDefined()
    expect(stated?.['way']).toEqual({ relay: 'set', port: 'on', mapping: 'not-public', via: 'punch', fellBack: 'no-public-relay' })
    expect(stated?.['holds']).toEqual({ any: true, roots: huge, names: huge, keys: 'unknown' })
    expect(keysIn(stated)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(Buffer.byteLength(JSON.stringify(stated))).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    const counted = PUBLISH_GROUPS.flatMap((group) => Object.entries((stated?.[group] ?? {}) as Record<string, number>).map(([outcome, count]) => ({ group, outcome, count })))
    expect(counted.length, 'every key the section has room for holds a count').toBeGreaterThan(40)
    expect(counted.every(({ count }) => count === huge), 'only the largest counts are stated').toBe(true)
    expect(Object.keys(stated ?? {}), 'the group whose one count was the fewest is left out whole').not.toContain(last)
  })

  it('states no address a relay or a router could have given: only the closed words of its own', () => {
    const section = createPublishSection()
    section.install('ipfs')
    section.follow({ relaySet: () => true, portOpens: () => true })
    section.reached({ mapping: { state: 'mapped', port: 51234 }, via: 'port', fellBack: 'none' })
    expect(JSON.stringify(packageSections().ipfs)).not.toMatch(/51234|\/ip4|\/dns|12D3Koo|:\/\//)
  })

  it('states where the node\'s API port stands at the broker in the closed words, and nothing while the broker says nothing or what it reads from throws', () => {
    const section = createPublishSection()
    section.install('ipfs')
    expect(packageSections().ipfs).not.toHaveProperty('apiPort')
    let word: 'held' | 'taken' | 'not-held' | undefined = 'taken'
    section.follow({ relaySet: () => false, portOpens: () => false, apiPort: () => word })
    expect(packageSections().ipfs?.['apiPort']).toBe('taken')
    word = 'held'
    expect(packageSections().ipfs?.['apiPort']).toBe('held')
    word = 'not-held'
    expect(packageSections().ipfs?.['apiPort']).toBe('not-held')
    word = undefined
    expect(packageSections().ipfs).not.toHaveProperty('apiPort')
    section.follow({ relaySet: () => false, portOpens: () => false, apiPort: () => { throw new Error('no broker') } })
    expect(packageSections().ipfs).not.toHaveProperty('apiPort')
    expect(packageSections().ipfs?.['way']).toBeDefined()
  })

  it('declares the key and the three words, so the section is not left out whole for stating them', () => {
    expect(SECTION_WORDS).toEqual(expect.arrayContaining(['apiPort', 'held', 'taken', 'not-held']))
  })
})
