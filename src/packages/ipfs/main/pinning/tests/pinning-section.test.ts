import { afterEach, describe, expect, it } from 'vitest'
import { SECTION_LIMITS, clearReportSections, packageSections } from '../../../../../main/diagnostics/package-sections.js'
import { SETUP_OUTCOMES, pinningReportOf } from '../../../pinning/pinning-report.js'
import type { PinningCounts } from '../../../pinning/pinning-report.js'
import { PINNING_WORDS, createPinningSection } from '../pinning-section.js'

afterEach(() => { clearReportSections() })

const keysIn = (value: unknown): number => typeof value === 'object' && value !== null ? Object.values(value).reduce<number>((sum, entry) => sum + 1 + keysIn(entry), 0) : 0

describe('the pinning page\'s section of the report', () => {
  it('says unknown until the page has said whether a service is set, then says it', () => {
    const section = createPinningSection()
    expect(section.install('ipfs-pinning')).toBe(true)
    expect(packageSections()['ipfs-pinning']).toEqual({ service: 'unknown', setups: {} })
    expect(section.take(pinningReportOf(false, {}, 5))).toBe(true)
    expect(packageSections()['ipfs-pinning']).toEqual({ service: 'none', setups: {} })
    expect(section.take(pinningReportOf(true, { kept: 1 }, 5))).toBe(true)
    expect(packageSections()['ipfs-pinning']).toEqual({ service: 'set', setups: { kept: 1 } })
  })

  it('adds up the loads of the page and states the sum, and a load that reports again replaces its own count', () => {
    const section = createPinningSection()
    section.take(pinningReportOf(true, { kept: 1, token: 2 }, 5))
    section.take(pinningReportOf(true, { kept: 1 }, 6))
    section.take(pinningReportOf(true, { kept: 2, token: 2 }, 5))
    expect(section.read()).toEqual({ service: 'set', setups: { kept: 3, token: 2 } })
  })

  it('leaves a report that is not the pinning page\'s to the others, and one whose set word is not 0 or 1 unread', () => {
    const section = createPinningSection()
    expect(section.take({ keepAnnounced: true })).toBe(false)
    expect(section.take({ 'pin.set': 7, 'pin.page': 5 })).toBe(true)
    expect(section.read()).toEqual({ service: 'unknown', setups: {} })
  })

  it('holds every word and count at once within the limits of a section, with no address, token or content id', () => {
    const section = createPinningSection()
    section.install('ipfs-pinning')
    const counts: PinningCounts = Object.fromEntries(SETUP_OUTCOMES.map((outcome) => [outcome, Number.MAX_SAFE_INTEGER]))
    section.take(pinningReportOf(true, counts, 9))
    const stated = packageSections()['ipfs-pinning']
    expect(stated, 'the section is not left out').toBeDefined()
    expect(Object.keys((stated as Record<string, Record<string, unknown>>)['setups'] ?? {})).toHaveLength(SETUP_OUTCOMES.length)
    expect(keysIn(stated)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(Buffer.byteLength(JSON.stringify(stated))).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    expect(PINNING_WORDS.every((word) => /^[A-Za-z0-9_-]{1,32}$/.test(word))).toBe(true)
    expect(JSON.stringify(stated)).not.toMatch(/https?:|pins\.|token|bafy|:\/\//)
  })
})
