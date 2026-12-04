// NAMES_OWNER_0_1: which account controls a name, as a code beside the lookups and not a function in one of them.
import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()
const module = OFFICIAL_MODULES.find((candidate) => candidate.code === 'NAMES_OWNER_0_1')

describe('NAMES_OWNER_0_1 as a module', () => {
  const answer = (owner: unknown, provenance: unknown = { by: 'Resolver', proven: false }): unknown => ({ owner, provenance })
  const ACCOUNT = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'

  it('holds one group and one function, in the name-resolution section and keyed by the name\'s namespace', () => {
    expect(module).toMatchObject({ kind: 'name-resolution', keyedBy: { arg: 'name', kind: 'namespace' }, waitWords: 'your name resolver', title: 'Names: owners' })
    expect([...registry.groupsFor('NAMES_OWNER_0_1')]).toEqual(['owner'])
    expect([...registry.functionsFor('NAMES_OWNER_0_1')]).toEqual(['owner'])
    expect(module?.functions['owner']).toMatchObject({ group: 'owner', deadlineMs: 30000, effect: 'network' })
    expect(registry.riskOf('NAMES_OWNER_0_1', 'owner')).toBe(2)
    expect(registry.isCoreAnswered('NAMES_OWNER_0_1', 'owner')).toBe(false)
  })

  it('is a code any caller may use: neither the code nor its group is for the browser alone', () => {
    expect(module?.browserOnly).toBeUndefined()
    expect(module?.coreAnswered).toBeUndefined()
    expect(module?.groups['owner']?.browserOnly).toBeUndefined()
    expect(module?.groups['owner']?.coreAnswered).toBeUndefined()
  })

  it('is a sibling of the lookups: none of them gains owner and this one has no resolve or payTo', () => {
    for (const code of ['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3', 'NAMES_PAY_0_1']) expect([...registry.functionsFor(code)], code).not.toContain('owner')
    expect([...registry.functionsFor('NAMES_OWNER_0_1')]).not.toContain('resolve')
    expect([...registry.functionsFor('NAMES_OWNER_0_1')]).not.toContain('payTo')
  })

  it('routes by the namespace of the name', () => {
    expect(registry.keyOf('NAMES_OWNER_0_1', 'owner', ['alice.eth'])).toEqual({ kind: 'namespace', value: 'alice.eth' })
  })

  it('takes one name of at most 253 characters', () => {
    expect(registry.checkCall('NAMES_OWNER_0_1', 'owner', ['alice.eth']).ok).toBe(true)
    expect(registry.checkCall('NAMES_OWNER_0_1', 'owner', ['a'.repeat(253)]).ok).toBe(true)
    expect(registry.checkCall('NAMES_OWNER_0_1', 'owner', ['a'.repeat(254)]).ok).toBe(false)
    for (const name of [0, null, undefined, true, {}, []]) expect(registry.checkCall('NAMES_OWNER_0_1', 'owner', [name]).ok, String(name)).toBe(false)
    expect(registry.checkCall('NAMES_OWNER_0_1', 'owner', []).ok).toBe(false)
    expect(registry.checkCall('NAMES_OWNER_0_1', 'owner', ['alice.eth', 60]).ok).toBe(false)
  })

  it('answers an account or null, with the provenance of resolve and an optional block', () => {
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer(ACCOUNT)).ok).toBe(true)
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer(null)).ok).toBe(true)
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer(ACCOUNT, { by: 'A resolver', proven: true, block: 21234567 })).ok).toBe(true)
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer('a'.repeat(90))).ok).toBe(true)
  })

  it('refuses an owner that is not text or is past 90 characters, and an answer short of its parts', () => {
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer('a'.repeat(91))).ok).toBe(false)
    for (const owner of [0, true, [], {}, undefined]) expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer(owner)).ok, String(owner)).toBe(false)
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', { owner: ACCOUNT }).ok).toBe(false)
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', { provenance: { by: 'Resolver', proven: false } }).ok).toBe(false)
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer(ACCOUNT, { by: 'Resolver' })).ok).toBe(false)
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer(ACCOUNT, { by: 'x'.repeat(81), proven: false })).ok).toBe(false)
    expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', answer(ACCOUNT, { by: 'Resolver', proven: true, block: -1 })).ok).toBe(false)
  })

  it('answers a result with no place for a record, a key or the wrapper of a name', () => {
    for (const extra of [{ records: [] }, { ipnsKey: 'k51' }, { wrapped: true }, { registry: 'v1' }]) {
      expect(registry.checkResult('NAMES_OWNER_0_1', 'owner', { ...(answer(ACCOUNT) as object), ...extra }).ok, Object.keys(extra)[0]).toBe(false)
    }
  })

  it('says in its words what a grant lets a resolver learn and what the site learns', () => {
    expect(module?.groups['owner']).toMatchObject({
      words: 'Find which account controls names such as alice.eth',
      section: 'name-resolution',
      risk: 2,
      learns: 'the names the site asks about',
      privacy: 'which accounts control the names you look up'
    })
  })

  it('states what the owner is, that a null is never filled from another resolver, who answers and when an answer is proven', () => {
    const text = module?.behaviour?.text ?? ''
    expect(text).toMatch(/controls the name/)
    expect(text).toMatch(/never the holder of a token/)
    expect(text).toMatch(/lower case/)
    expect(text).toMatch(/null/)
    expect(text).toMatch(/nothing fills it: not another resolver/)
    expect(text).toMatch(/first resolver/)
    expect(text).toMatch(/ends the call as unavailable or timeout/)
    expect(text).toMatch(/proven is true only when the resolver says it proved the owner/)
  })

  it('keeps a name that is not one an error in its vectors, and the other vector live, as NAMES_0_1 does', () => {
    const vectors = module?.behaviour?.vectors ?? []
    expect(vectors.map((vector) => [vector.fn, vector.args])).toEqual([['owner', ['not a name!']], ['owner', ['vitalik.eth']]])
    expect(vectors[0]?.expect).toEqual({ kind: 'error', code: 'invalid' })
    expect(vectors[0]?.live).toBeUndefined()
    expect(vectors[1]?.expect).toEqual({ kind: 'shape' })
    expect(vectors[1]?.live).toBe(true)
  })
})
