// NAMES_0_3: the lookup of NAMES_0_2 with the record types of an address, and nothing a resolver of another name system could not answer.
import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()
const byCode = (code: string) => OFFICIAL_MODULES.find((module) => module.code === code)

describe('NAMES_0_3 as a module', () => {
  const answer = (records: readonly unknown[]): unknown => ({ ownerDefault: null, records, provenance: { by: 'Resolver', proven: false } })
  const address = (type: string, value: string): { type: string, value: string } => ({ type, value })
  type Resolve = { result: { fields: { records: { items: { fields: { type: { values: string[] } } }, maxItems: number } } } }
  const resolveOf = (code: string): Resolve => byCode(code)?.functions['resolve'] as unknown as Resolve
  const typesOf = (code: string): string[] => resolveOf(code).result.fields.records.items.fields.type.values

  it('holds the resolve group of NAMES_0_2 and no manage group, so a resolver that answers it is asked for nothing it cannot do', () => {
    expect([...registry.groupsFor('NAMES_0_3')]).toEqual(['resolve'])
    expect([...registry.functionsFor('NAMES_0_3')]).toEqual(['resolve'])
    expect(byCode('NAMES_0_3')).toMatchObject({ kind: 'name-resolution', keyedBy: { arg: 'name', kind: 'namespace' }, waitWords: 'your name resolver' })
    expect(registry.riskOf('NAMES_0_3', 'resolve')).toBe(registry.riskOf('NAMES_0_2', 'resolve'))
    expect(registry.isCoreAnswered('NAMES_0_3', 'resolve')).toBe(false)
  })

  it('answers resolve in the shape of NAMES_0_2, with the record types ipv4 and ipv6 besides the others', () => {
    expect(typesOf('NAMES_0_3')).toEqual([...typesOf('NAMES_0_2'), 'ipv4', 'ipv6'])
    const without = (code: string): unknown => JSON.parse(JSON.stringify(resolveOf(code), (key, value: unknown) => key === 'values' ? undefined : value))
    expect(without('NAMES_0_3')).toEqual(without('NAMES_0_2'))
    expect(registry.checkCall('NAMES_0_3', 'resolve', ['example.com']).ok).toBe(true)
    expect(registry.checkCall('NAMES_0_3', 'resolve', ['a'.repeat(254)]).ok).toBe(false)
  })

  it('accepts a record of either address type, and the same records NAMES_0_2 does', () => {
    expect(registry.checkResult('NAMES_0_3', 'resolve', answer([address('ipv4', '93.184.216.34'), address('ipv6', '2606:2800:220:1::248')])).ok).toBe(true)
    expect(registry.checkResult('NAMES_0_3', 'resolve', answer([address('ipfs', 'ipfs://bafy'), address('https', 'https://example.com'), address('ipv4', '93.184.216.34')])).ok).toBe(true)
    expect(registry.checkResult('NAMES_0_3', 'resolve', { ownerDefault: { type: 'ipfs', value: 'ipfs://bafy' }, records: [], provenance: { by: 'Resolver', proven: true, block: 1 } }).ok).toBe(true)
    for (const type of ['contentHash', 'ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http', 'ddoc']) expect(registry.checkResult('NAMES_0_3', 'resolve', answer([address(type, 'x')])).ok, type).toBe(true)
  })

  it('holds the answer to sixteen records and to a type it knows, as NAMES_0_2 does', () => {
    expect(registry.checkResult('NAMES_0_3', 'resolve', answer(Array.from({ length: 16 }, () => address('ipv4', '8.8.8.8')))).ok).toBe(true)
    expect(registry.checkResult('NAMES_0_3', 'resolve', answer(Array.from({ length: 17 }, () => address('ipv4', '8.8.8.8')))).ok).toBe(false)
    for (const type of ['ipv5', 'IPV4', 'ip', 'a', 'aaaa', '']) expect(registry.checkResult('NAMES_0_3', 'resolve', answer([address(type, '8.8.8.8')])).ok, type).toBe(false)
  })

  it('leaves NAMES_0_1 and NAMES_0_2 as they were: neither may answer an address', () => {
    for (const code of ['NAMES_0_1', 'NAMES_0_2']) {
      expect(typesOf(code), code).not.toContain('ipv4')
      expect(registry.checkResult(code, 'resolve', answer([address('ipv4', '8.8.8.8')])).ok, code).toBe(false)
      expect(registry.checkResult(code, 'resolve', answer([address('ipv6', '2001:db8::1')])).ok, code).toBe(false)
    }
  })

  it('says in its words that a resolver may send a name to a server it chooses and that the site\'s own certificate is still checked', () => {
    const module = byCode('NAMES_0_3')
    const group = module?.groups['resolve']
    expect(group?.words).toMatch(/address of a server/)
    expect(group?.learns).toMatch(/address of any server it chooses/)
    expect(group?.learns).toMatch(/own certificate is still checked/)
    expect(group?.privacy).toMatch(/server the resolver chose/)
    expect(group?.privacy).toMatch(/own certificate/)
    expect(module?.behaviour?.text).toMatch(/send a name to a server it chooses/)
    expect(module?.behaviour?.text).toMatch(/site's own certificate is checked/)
  })

  it('keeps a lookup of a name that is not one an error, in its vectors as NAMES_0_1 does', () => {
    const vectors = byCode('NAMES_0_3')?.behaviour?.vectors ?? []
    expect(vectors.map((vector) => vector.fn)).toEqual(['resolve', 'resolve'])
    expect(vectors[0]?.expect).toEqual({ kind: 'error', code: 'invalid' })
    expect(vectors[1]?.live).toBe(true)
  })
})
