// NAMES_PAY_0_1: which account a name is paid to, on the coin the caller names, as a code beside the lookups and not a function in one of them.
import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()
const byCode = (code: string) => OFFICIAL_MODULES.find((module) => module.code === code)
const module = byCode('NAMES_PAY_0_1')

describe('NAMES_PAY_0_1 as a module', () => {
  const answer = (recipient: unknown, provenance: unknown = { by: 'Resolver', proven: false }): unknown => ({ recipient, provenance })
  const ADDRESS = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

  it('holds one group and one function, in the name-resolution section and keyed by the name\'s namespace', () => {
    expect(module).toMatchObject({ kind: 'name-resolution', keyedBy: { arg: 'name', kind: 'namespace' }, waitWords: 'your name resolver', title: 'Names: payment accounts' })
    expect([...registry.groupsFor('NAMES_PAY_0_1')]).toEqual(['pay-to'])
    expect([...registry.functionsFor('NAMES_PAY_0_1')]).toEqual(['payTo'])
    expect(module?.functions['payTo']).toMatchObject({ group: 'pay-to', deadlineMs: 30000, effect: 'network' })
    expect(registry.riskOf('NAMES_PAY_0_1', 'pay-to')).toBe(2)
    expect(registry.isCoreAnswered('NAMES_PAY_0_1', 'payTo')).toBe(false)
  })

  it('is a sibling of the lookups: none of them gains payTo and this one has no resolve', () => {
    for (const code of ['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3']) expect([...registry.functionsFor(code)], code).not.toContain('payTo')
    expect([...registry.functionsFor('NAMES_PAY_0_1')]).not.toContain('resolve')
  })

  it('takes a name of at most 253 characters and a coin type that is a whole number from 0 to 4294967295', () => {
    for (const coin of [0, 60, 2147483650, 2147483748, 4294967295]) expect(registry.checkCall('NAMES_PAY_0_1', 'payTo', ['alice.eth', coin]).ok, String(coin)).toBe(true)
    expect(registry.checkCall('NAMES_PAY_0_1', 'payTo', ['a'.repeat(254), 60]).ok).toBe(false)
    for (const coin of [-1, 4294967296, 1.5, Number.NaN, '60', null, undefined, true]) expect(registry.checkCall('NAMES_PAY_0_1', 'payTo', ['alice.eth', coin]).ok, String(coin)).toBe(false)
  })

  it('needs both arguments: a call with no coin type is refused, since no coin is ever assumed', () => {
    expect(registry.checkCall('NAMES_PAY_0_1', 'payTo', ['alice.eth']).ok).toBe(false)
    expect(registry.checkCall('NAMES_PAY_0_1', 'payTo', []).ok).toBe(false)
    expect(registry.checkCall('NAMES_PAY_0_1', 'payTo', ['alice.eth', 60, 'extra']).ok).toBe(false)
  })

  it('leaves the choice of coin to the browser: the shape takes any whole number, and the vectors hold no coin refusal a resolver would repeat', () => {
    for (const coin of [0x80000000, 0x80000001, 1, 61]) expect(registry.checkCall('NAMES_PAY_0_1', 'payTo', ['alice.eth', coin]).ok, String(coin)).toBe(true)
    const vectors = module?.behaviour?.vectors ?? []
    expect(vectors.map((vector) => [vector.fn, vector.args])).toEqual([['payTo', ['not a name!', 60]], ['payTo', ['vitalik.eth', 60]]])
  })

  it('answers an account or null, with the provenance of resolve and an optional block', () => {
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', answer(ADDRESS)).ok).toBe(true)
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', answer(null)).ok).toBe(true)
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', answer(ADDRESS, { by: 'Orivon\'s ENS', proven: true, block: 21234567 })).ok).toBe(true)
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', answer('a'.repeat(90))).ok).toBe(true)
  })

  it('refuses a recipient that is not text or is past 90 characters, and an answer short of its parts', () => {
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', answer('a'.repeat(91))).ok).toBe(false)
    for (const recipient of [0, true, [], {}, undefined]) expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', answer(recipient)).ok, String(recipient)).toBe(false)
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', { recipient: ADDRESS }).ok).toBe(false)
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', { provenance: { by: 'Resolver', proven: false } }).ok).toBe(false)
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', answer(ADDRESS, { by: 'Resolver' })).ok).toBe(false)
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', answer(ADDRESS, { by: 'x'.repeat(81), proven: false })).ok).toBe(false)
  })

  it('answers a result with no place for an account of another coin, a name or a record', () => {
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', { ...(answer(ADDRESS) as object), records: [] }).ok).toBe(false)
    expect(registry.checkResult('NAMES_PAY_0_1', 'payTo', { ...(answer(ADDRESS) as object), coinType: 60 }).ok).toBe(false)
  })

  it('says in its words what a grant lets a resolver learn and what the site learns', () => {
    const group = module?.groups['pay-to']
    expect(group).toMatchObject({
      words: 'Find which account names such as alice.eth are paid to',
      section: 'name-resolution',
      risk: 2,
      learns: 'the names the site asks about and the coin it asks for',
      privacy: 'which accounts the names you look up are paid to'
    })
  })

  it('states the coins it takes and refuses, the form of the recipient, and that a null is never filled from another resolver, coin or chain', () => {
    const text = module?.behaviour?.text ?? ''
    expect(text).toMatch(/ENSIP-9/)
    expect(text).toMatch(/Bitcoin/)
    expect(text).toMatch(/0x80000000/)
    expect(text).toMatch(/0x80000001/)
    expect(text).toMatch(/EIP-55/)
    expect(text).toMatch(/zero address/)
    expect(text).toMatch(/null/)
    expect(text).toMatch(/never filled|no other resolver|not another/)
    expect(text).toMatch(/another coin/)
    expect(text).toMatch(/another chain/)
  })

  it('states that one resolver answers and its failure ends the call, and when an answer is proven', () => {
    const text = module?.behaviour?.text ?? ''
    expect(text).toMatch(/first resolver/)
    expect(text).toMatch(/ends the call/)
    expect(text).toMatch(/proven when the resolver says it proved it/)
    expect(text).toMatch(/row/)
    expect(text).toMatch(/light client/)
    expect(text).toMatch(/verified block/)
  })

  it('keeps a name that is not one an error in its vectors, and the other vector live, as NAMES_0_1 does', () => {
    const vectors = module?.behaviour?.vectors ?? []
    expect(vectors[0]?.expect).toEqual({ kind: 'error', code: 'invalid' })
    expect(vectors[0]?.live).toBeUndefined()
    expect(vectors[1]?.expect).toEqual({ kind: 'shape' })
    expect(vectors[1]?.live).toBe(true)
  })
})
