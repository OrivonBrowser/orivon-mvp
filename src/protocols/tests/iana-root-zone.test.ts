import { describe, expect, it } from 'vitest'
import snapshot from '../iana-root-zone.json'
import { IANA_ROOT_ZONE, RESERVED_TOP_LEVEL_DOMAINS, rootZoneHolds } from '../reserved-names.js'

describe('the snapshot of IANA\'s root zone', () => {
  it('says which file it was taken from and which version of it', () => {
    expect(snapshot.registry).toBe('https://data.iana.org/TLD/tlds-alpha-by-domain.txt')
    expect(snapshot.version).toMatch(/^Version \d{10}, Last Updated \w{3} \w{3} \d{1,2} \d\d:\d\d:\d\d \d{4} UTC$/)
    expect(snapshot.source).toMatch(/Refresh:/)
  })

  it('lists each label once, as lower-case letters, digits and hyphens, an internationalised one as punycode', () => {
    expect(snapshot.tlds.length).toBeGreaterThan(1000)
    expect(new Set(snapshot.tlds).size).toBe(snapshot.tlds.length)
    for (const label of snapshot.tlds) expect(label, label).toMatch(/^(?:[a-z][a-z0-9-]{0,61}[a-z0-9]|[a-z]{2}|xn--[a-z0-9-]{1,59})$/)
  })

  it('is the set `IANA_ROOT_ZONE` reads', () => {
    expect(IANA_ROOT_ZONE.size).toBe(snapshot.tlds.length)
    for (const label of ['com', 'org', 'net', 'uk', 'de', 'dev', 'arpa', 'xn--p1ai']) expect(IANA_ROOT_ZONE.has(label), label).toBe(true)
  })

  it('holds none of the special-use names, and none the browser reserves but `arpa`, which the root zone delegates', () => {
    for (const label of ['alt', 'onion', 'i2p', 'localhost', 'local', 'test', 'example', 'invalid']) expect(IANA_ROOT_ZONE.has(label), label).toBe(false)
    for (const label of RESERVED_TOP_LEVEL_DOMAINS) expect(IANA_ROOT_ZONE.has(label), label).toBe(label === 'arpa')
  })
})

describe('rootZoneHolds', () => {
  it.each(['com', '.com', 'COM', '.Org', 'xn--p1ai', '.xn--p1ai', 'uk', 'arpa'])('says the internet\'s DNS serves %s', (domain) => {
    expect(rootZoneHolds(domain)).toBe(true)
  })

  it.each(['onion', '.onion', 'alt', 'i2p', 'localhost', 'tunnelled', '.tunnelled', 'eth', '.eth', 'orivon', ''])('says the internet\'s DNS does not serve %j', (domain) => {
    expect(rootZoneHolds(domain)).toBe(false)
  })

  it('says it of every label of the snapshot and of no label it lacks, whatever the spelling', () => {
    for (const label of snapshot.tlds) { expect(rootZoneHolds(label), label).toBe(true); expect(rootZoneHolds(`.${label.toUpperCase()}`), label).toBe(true) }
    expect(rootZoneHolds(`zz${snapshot.tlds[0] ?? ''}notatld`)).toBe(false)
  })

  it('reads what is not text as a domain the root zone does not hold', () => {
    expect(rootZoneHolds(undefined as unknown as string)).toBe(false)
    expect(rootZoneHolds(7 as unknown as string)).toBe(false)
  })
})
