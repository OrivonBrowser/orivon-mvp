import { describe, expect, it } from 'vitest'
import { NameRouter } from '../../../protocols/name-router.js'
import type { NameGroup } from '../../../protocols/name-router.js'
import { isOutsideDns } from '../outside-dns.js'

const on = (id: string): NameGroup['rows'][number] => ({ kind: 'integration', id, state: 'on' })
const ENGINE: NameGroup['rows'][number] = { kind: 'engine', id: 'engine', state: 'on' }

/** A router with `groups` fed, and a record that holds `found`, as the browser composes the two. */
function reads (groups: readonly NameGroup[] | undefined, found: readonly string[] = []): Parameters<typeof isOutsideDns>[0] {
  const router = new NameRouter()
  if (groups !== undefined) router.setGroups(groups)
  return { isFound: (host) => found.some((domain) => host.toLowerCase().endsWith(`.${domain}`)), router }
}

const withEns = reads([{ key: '.eth', rows: [on('ens'), ENGINE] }, { key: '.namespaced', rows: [on('resolver')] }])

describe('whether a typed name is one that no public DNS serves and no integration answers', () => {
  it('is true for a name under a domain the root zone does not hold that nothing found and nothing installed answers: its path is the engine\'s', () => {
    for (const host of ['shop.tunnelled', 'a.b.tunnelled', 'SHOP.Tunnelled', 'shop.tunnelled.', 'shop。tunnelled']) expect(isOutsideDns(withEns, host), host).toBe(true)
  })

  it('is true for a name under a found domain, with no table given and with the domain on the integration path', () => {
    expect(isOutsideDns(reads(undefined, ['tunnelled']), 'shop.tunnelled')).toBe(true)
    expect(isOutsideDns(reads([{ key: '.tunnelled', rows: [{ kind: 'engine', id: 'engine', state: 'off' }] }], ['tunnelled']), 'shop.tunnelled')).toBe(true)
  })

  it('is false before a table was given: every name would read as the engine\'s, and nothing has been said yet', () => {
    expect(isOutsideDns(reads(undefined), 'shop.tunnelled')).toBe(false)
    expect(isOutsideDns(reads(undefined), 'vitalik.eth')).toBe(false)
  })

  it('is false for a name on the integration path: the verifier serves it, an installed namespace and .eth among them', () => {
    for (const host of ['vitalik.eth', 'VITALIK.ETH', 'shop.namespaced', 'a.b.namespaced', 'shop.orivon']) expect(isOutsideDns(withEns, host), host).toBe(false)
  })

  it('is false for every name when the group of every other name puts them on the integration path, and when the table is the closed one', () => {
    const everyOther = reads([{ key: '*', rows: [on('resolver'), ENGINE] }])
    expect(isOutsideDns(everyOther, 'shop.tunnelled')).toBe(false)
    const closed = new NameRouter()
    closed.failClosed()
    expect(isOutsideDns({ isFound: () => false, router: closed }, 'shop.tunnelled')).toBe(false)
  })

  it('is true for a name a group put on the engine path, and false once the group\'s engine row is switched off', () => {
    expect(isOutsideDns(reads([{ key: '.tunnelled', rows: [ENGINE] }]), 'shop.tunnelled')).toBe(true)
    expect(isOutsideDns(reads([{ key: '.tunnelled', rows: [{ kind: 'engine', id: 'engine', state: 'off' }] }]), 'shop.tunnelled')).toBe(false)
  })

  it('is false for a name under a domain the root zone holds, an internationalised one included', () => {
    for (const host of ['example.com', 'www.example.org', 'пример.рф', 'tunnelled.example.com', 'example.com.']) expect(isOutsideDns(withEns, host), host).toBe(false)
  })

  it('is false for an address and a single label, which are no name under a domain', () => {
    for (const host of ['localhost', 'nas', '127.0.0.1', '10.0.0.5', '[::1]', '']) expect(isOutsideDns(withEns, host), host).toBe(false)
  })

  it('is false for text the URL parser reads as no host', () => {
    for (const host of ['bad host.tunnelled', '.']) expect(isOutsideDns(withEns, host), host).toBe(false)
  })
})
