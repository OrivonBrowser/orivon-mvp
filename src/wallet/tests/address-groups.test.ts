import { describe, expect, it } from 'vitest'
import {
  MAIN_GROUP_ID, MAX_ADDRESSES, MAX_OWN_INDEXES, allocateGroup, choiceFor, counterOf, emptyTriageState, ensureIndex, forgetAccountChoices, forgetAllSites, forgetSite, groupOf, indexOf,
  isValidLabel, ownIndexesOf, renameGroup, setSiteChoice, takeUnusedIndex
} from '../address-groups.js'
import type { TriageEdit, TriageState } from '../address-groups.js'
import { MAX_OWN_INDEXES_PER_REQUEST } from '../account.js'
import { parseTriageState } from '../triage-state.js'
import { HARDENED } from '../key-list.js'
import { BTC, ETH, NOSTR } from './fixtures.js'

const SITE = 'https://shop.example'

function ok (edit: TriageEdit): TriageState {
  if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
  return edit.state
}

function group (state: TriageState, id: string, codes: string[] = [ETH]): TriageState {
  const allocation = allocateGroup(state, { id, label: id, codes })
  if (!allocation.ok) throw new Error(`refused: ${allocation.reason}`)
  return allocation.state
}

/** Every (code, index) a group holds, and whether two groups hold one. */
function sharedIndexes (state: TriageState): string[] {
  const seen = new Map<string, string>()
  const shared: string[] = []
  for (const held of state.groups) {
    for (const [code, index] of Object.entries(held.indexes)) {
      const key = `${code}:${String(index)}`
      if (seen.has(key)) shared.push(`${key} in ${seen.get(key) ?? ''} and ${held.id}`)
      seen.set(key, held.id)
    }
  }
  return shared
}

describe('a fresh state', () => {
  it('holds the main group, no choice and no counter', () => {
    expect(emptyTriageState()).toEqual({ version: 1, groups: [{ id: MAIN_GROUP_ID, label: 'Main', indexes: {} }], choices: [], next: {} })
  })
})

describe('a state with a start of its own for separate groups', () => {
  const START = 2 ** 30 + 9

  it('gives the main group its first index and a separate group the start, then the ones after it', () => {
    const state = group(group(emptyTriageState(START), 'a', [ETH, BTC]), 'b', [ETH])
    expect(groupOf(state, MAIN_GROUP_ID)?.indexes).toEqual({ [ETH]: 0, [BTC]: 0 })
    expect(groupOf(state, 'a')?.indexes).toEqual({ [ETH]: START, [BTC]: START })
    expect(groupOf(state, 'b')?.indexes).toEqual({ [ETH]: START + 1 })
    expect(state.separateFrom).toBe(START)
    expect(sharedIndexes(state)).toEqual([])
  })

  it('keeps it through every edit, and a state without one still starts at MAX_ADDRESSES', () => {
    let state = group(emptyTriageState(START), 'a')
    state = ok(setSiteChoice(state, { principal: SITE, code: ETH, groupId: 'a' }))
    expect(state.separateFrom).toBe(START)
    expect(forgetAllSites(state).separateFrom).toBe(START)
    expect(forgetSite(state, SITE).separateFrom).toBe(START)
    expect(ok(renameGroup(state, 'a', 'A')).separateFrom).toBe(START)
    expect('separateFrom' in emptyTriageState()).toBe(false)
    expect(indexOf(groupOf(group(emptyTriageState(), 'a'), 'a') as never, ETH)).toBe(MAX_ADDRESSES)
  })
})

describe('group indexes are never reused', () => {
  it('gives the main group the first index of a code, whichever group asks first', () => {
    const state = group(emptyTriageState(), 'persona', [ETH])
    expect(indexOf(groupOf(state, MAIN_GROUP_ID) as never, ETH)).toBe(0)
    expect(indexOf(groupOf(state, 'persona') as never, ETH)).toBe(MAX_ADDRESSES)
    expect(counterOf(state, ETH)).toBe(MAX_ADDRESSES + 1)
  })

  it('counts each code on its own, and gives one group an index for each code it is made for', () => {
    const state = group(group(emptyTriageState(), 'a', [ETH, BTC]), 'b', [ETH, NOSTR])
    expect(groupOf(state, 'a')?.indexes).toEqual({ [ETH]: MAX_ADDRESSES, [BTC]: MAX_ADDRESSES })
    expect(groupOf(state, 'b')?.indexes).toEqual({ [ETH]: MAX_ADDRESSES + 1, [NOSTR]: MAX_ADDRESSES })
    expect(groupOf(state, MAIN_GROUP_ID)?.indexes).toEqual({ [ETH]: 0, [BTC]: 0, [NOSTR]: 0 })
    expect(sharedIndexes(state)).toEqual([])
  })

  it('does not move an index a group already holds', () => {
    const state = group(emptyTriageState(), 'a')
    expect(ok(ensureIndex(state, 'a', ETH))).toBe(state)
  })

  it('takes a later index for a code a group was not made for, and keeps the others where they were', () => {
    const made = group(emptyTriageState(), 'a', [ETH])
    const grown = ok(ensureIndex(made, 'a', BTC))
    expect(groupOf(grown, 'a')?.indexes).toEqual({ [ETH]: MAX_ADDRESSES, [BTC]: MAX_ADDRESSES })
    expect(counterOf(grown, BTC)).toBe(MAX_ADDRESSES + 1)
  })

  it('never hands out an index again after the choice that held it is forgotten', () => {
    let state = group(emptyTriageState(), 'a')
    state = ok(setSiteChoice(state, { principal: SITE, code: ETH, groupId: 'a' }))
    const before = counterOf(state, ETH)
    state = forgetSite(state, SITE)
    expect(counterOf(state, ETH)).toBe(before)
    state = group(state, 'b')
    expect(indexOf(groupOf(state, 'b') as never, ETH)).toBe(before)
    expect(sharedIndexes(state)).toEqual([])
  })

  it('never lowers a counter when every choice or an account\'s choices are forgotten', () => {
    let state = group(group(emptyTriageState(), 'a'), 'b')
    state = ok(setSiteChoice(state, { principal: SITE, code: ETH, groupId: 'a', accountEntryId: 'builtin:mnemonic', accountId: 'main' }))
    const counters = state.next
    expect(forgetAccountChoices(state, 'builtin:mnemonic', 'main').next).toEqual(counters)
    expect(forgetAccountChoices(state, 'builtin:mnemonic', 'main').choices).toEqual([])
    expect(forgetAllSites(state).next).toEqual(counters)
    expect(forgetAllSites(state).groups).toEqual(state.groups)
  })

  it('keeps forgetting scoped: another account\'s choices and other principals stay', () => {
    let state = ok(setSiteChoice(emptyTriageState(), { principal: SITE, code: ETH, groupId: MAIN_GROUP_ID, accountEntryId: 'builtin:mnemonic', accountId: 'main' }))
    state = ok(setSiteChoice(state, { principal: 'https://b.example', code: ETH, groupId: MAIN_GROUP_ID, accountEntryId: 'https://l.example#ledger', accountId: 'main' }))
    expect(forgetAccountChoices(state, 'builtin:mnemonic', 'main').choices.map((choice) => choice.principal)).toEqual(['https://b.example'])
    expect(forgetSite(state, 'https://b.example').choices.map((choice) => choice.principal)).toEqual([SITE])
  })

  it('refuses a counter that has run out instead of wrapping into the hardened range', () => {
    const spent: TriageState = { ...emptyTriageState(), next: { [ETH]: HARDENED } }
    expect(allocateGroup(spent, { id: 'a', label: 'a', codes: [ETH] })).toEqual({ ok: false, reason: 'exhausted' })
    expect(ensureIndex(spent, MAIN_GROUP_ID, ETH)).toEqual({ ok: false, reason: 'exhausted' })
    const last: TriageState = { ...emptyTriageState(), next: { [ETH]: HARDENED - 1 } }
    expect(ok(ensureIndex(last, MAIN_GROUP_ID, ETH)).next[ETH]).toBe(HARDENED)
  })
})

describe('allocateGroup', () => {
  it('refuses the main id, a duplicate, a bad id, a bad label and a bad code, and changes nothing', () => {
    const state = group(emptyTriageState(), 'a')
    const refusal = (input: { id: string, label: string, codes: string[] }): string => {
      const result = allocateGroup(state, input)
      return result.ok ? 'accepted' : result.reason
    }
    expect(refusal({ id: MAIN_GROUP_ID, label: 'x', codes: [ETH] })).toBe('invalid-group')
    expect(refusal({ id: 'A', label: 'x', codes: [ETH] })).toBe('invalid-group')
    expect(refusal({ id: '-a', label: 'x', codes: [ETH] })).toBe('invalid-group')
    expect(refusal({ id: 'a', label: 'x', codes: [ETH] })).toBe('duplicate-group')
    expect(refusal({ id: 'b', label: '', codes: [ETH] })).toBe('invalid-label')
    expect(refusal({ id: 'b', label: 'x', codes: ['eth'] })).toBe('invalid-code')
    expect(refusal({ id: 'b', label: 'x', codes: [ETH, ETH] })).toBe('invalid-code')
    expect(refusal({ id: 'b', label: 'x', codes: ['__proto__'] })).toBe('invalid-code')
    expect(refusal({ id: 'b', label: 'x', codes: Array.from({ length: 17 }, (_, at) => `COIN${String(at)}_0_1`) })).toBe('invalid-code')
    expect(state.groups).toHaveLength(2)
  })

  it('refuses a code that would write through a prototype', () => {
    const state = emptyTriageState()
    expect(ensureIndex(state, MAIN_GROUP_ID, '__proto__')).toEqual({ ok: false, reason: 'invalid-code' })
    expect(ensureIndex(state, MAIN_GROUP_ID, 'constructor')).toEqual({ ok: false, reason: 'invalid-code' })
    expect(counterOf(state, 'constructor')).toBe(0)
    expect(indexOf(groupOf(state, MAIN_GROUP_ID) as never, 'toString')).toBeUndefined()
  })
})

describe('labels', () => {
  it.each([
    ['Shop', true],
    ['A persona for the forum', true],
    ['', false],
    [' padded', false],
    ['padded ', false],
    ['line\nbreak', false],
    ['tab\there', false],
    ['bidi ‮evil', false],
    ['mark‎here', false],
    ['separator here', false],
    ['x'.repeat(60), true],
    ['x'.repeat(61), false]
  ])('%j is %s', (text, expected) => {
    expect(isValidLabel(text)).toBe(expected)
  })

  it('renames a group, and refuses a bad label and an unknown group', () => {
    const state = group(emptyTriageState(), 'a')
    expect(groupOf(ok(renameGroup(state, 'a', 'Forum')), 'a')?.label).toBe('Forum')
    expect(renameGroup(state, 'a', 'x‮')).toEqual({ ok: false, reason: 'invalid-label' })
    expect(renameGroup(state, 'nope', 'Forum')).toEqual({ ok: false, reason: 'unknown-group' })
  })
})

describe('setSiteChoice', () => {
  it('keys the choice on the calling principal and code, and replaces an earlier one', () => {
    let state = group(emptyTriageState(), 'a')
    state = ok(setSiteChoice(state, { principal: SITE, code: ETH, groupId: 'a' }))
    state = ok(setSiteChoice(state, { principal: SITE, code: ETH, groupId: MAIN_GROUP_ID, listId: 'builtin:eth-metamask' }))
    state = ok(setSiteChoice(state, { principal: `integration:${SITE}#pay`, code: ETH, groupId: 'a' }))
    expect(state.choices).toHaveLength(2)
    expect(choiceFor(state, SITE, ETH)).toEqual({ principal: SITE, code: ETH, groupId: MAIN_GROUP_ID, listId: 'builtin:eth-metamask' })
    expect(choiceFor(state, `integration:${SITE}#pay`, ETH)?.groupId).toBe('a')
    expect(choiceFor(state, SITE, BTC)).toBeUndefined()
  })

  it('stores only the six known fields of a choice, so the saved file reads back', () => {
    const wide = { principal: SITE, code: ETH, groupId: MAIN_GROUP_ID, listId: 'l', accountEntryId: 'x', accountId: 'y', extra: 1 }
    const state = ok(setSiteChoice(emptyTriageState(), wide))
    expect(Object.keys(state.choices[0] as object).sort()).toEqual(['accountEntryId', 'accountId', 'code', 'groupId', 'listId', 'principal'])
    expect(parseTriageState(JSON.parse(JSON.stringify(state)), { acceptPrincipal: () => true }).ok).toBe(true)
  })

  it('keeps the group, and so its index, when the list or the account changes', () => {
    let state = ok(setSiteChoice(group(emptyTriageState(), 'a'), { principal: SITE, code: ETH, groupId: 'a' }))
    const held = indexOf(groupOf(state, 'a') as never, ETH)
    state = ok(setSiteChoice(state, { principal: SITE, code: ETH, groupId: 'a', listId: 'builtin:eth-ledger-live' }))
    state = ok(setSiteChoice(state, { principal: SITE, code: ETH, groupId: 'a', listId: 'builtin:eth-ledger-live', accountEntryId: 'x', accountId: 'y' }))
    expect(indexOf(groupOf(state, 'a') as never, ETH)).toBe(held)
    expect(counterOf(state, ETH)).toBe(MAX_ADDRESSES + 1)
  })

  it('gives the chosen group an index for a code it lacks', () => {
    const state = ok(setSiteChoice(group(emptyTriageState(), 'a', [ETH]), { principal: SITE, code: BTC, groupId: 'a' }))
    expect(indexOf(groupOf(state, 'a') as never, BTC)).toBe(MAX_ADDRESSES)
    expect(indexOf(groupOf(state, MAIN_GROUP_ID) as never, BTC)).toBe(0)
  })

  it.each([
    [{ principal: '', code: ETH, groupId: MAIN_GROUP_ID }, 'invalid-choice'],
    [{ principal: 'internal:wallet', code: ETH, groupId: MAIN_GROUP_ID }, 'invalid-choice'],
    [{ principal: SITE, code: 'eth', groupId: MAIN_GROUP_ID }, 'invalid-choice'],
    [{ principal: SITE, code: ETH, groupId: 'nope' }, 'unknown-group'],
    [{ principal: SITE, code: ETH, groupId: MAIN_GROUP_ID, accountId: 'y' }, 'invalid-choice'],
    [{ principal: SITE, code: ETH, groupId: MAIN_GROUP_ID, accountEntryId: 'x' }, 'invalid-choice'],
    [{ principal: SITE, code: ETH, groupId: MAIN_GROUP_ID, listId: '' }, 'invalid-choice']
  ])('refuses %j as %s', (choice, reason) => {
    expect(setSiteChoice(emptyTriageState(), choice)).toEqual({ ok: false, reason })
  })
})

describe('an index taken for an address no group holds', () => {
  it('is the next unused one of the code, and the counter moves past it so no group is ever given it', () => {
    let state = ok(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, BTC))
    const taken = ok(takeUnusedIndex(state, BTC))
    expect(counterOf(taken, BTC) - 1).toBe(1)
    state = ok(takeUnusedIndex(taken, BTC))
    expect(counterOf(state, BTC) - 1).toBe(2)
    const grouped = group(state, 'own', [BTC])
    expect(indexOf(groupOf(grouped, 'own') as NonNullable<ReturnType<typeof groupOf>>, BTC)).toBe(MAX_ADDRESSES)
    expect(sharedIndexes(grouped)).toEqual([])
    const later = ok(takeUnusedIndex(grouped, BTC))
    expect(counterOf(later, BTC) - 1).toBe(MAX_ADDRESSES + 1)
  })

  it('counts each code on its own and changes nothing else', () => {
    const base = ok(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    const taken = ok(takeUnusedIndex(base, BTC))
    expect(taken.next).toEqual({ [ETH]: 1, [BTC]: 1 })
    expect(taken.groups).toEqual(base.groups)
    expect(taken.choices).toEqual(base.choices)
  })

  it('keeps every index it took, lowest first and per code, so the balance can read it wherever it lies', () => {
    let state = group(ok(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, BTC)), 'site', [BTC])
    for (let taken = 0; taken < 3; taken++) state = ok(takeUnusedIndex(state, BTC))
    state = ok(takeUnusedIndex(state, ETH))
    expect(ownIndexesOf(state, BTC)).toEqual([MAX_ADDRESSES + 1, MAX_ADDRESSES + 2, MAX_ADDRESSES + 3])
    expect(ownIndexesOf(state, ETH)).toEqual([0])
    expect(ownIndexesOf(emptyTriageState(), BTC)).toEqual([])
  })

  it('is refused once a code has taken as many as the balance may read, and the state is left as it was', () => {
    let state = ok(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, BTC))
    for (let taken = 0; taken < MAX_OWN_INDEXES; taken++) state = ok(takeUnusedIndex(state, BTC))
    expect(ownIndexesOf(state, BTC)).toHaveLength(MAX_OWN_INDEXES)
    expect(takeUnusedIndex(state, BTC)).toEqual({ ok: false, reason: 'too-many' })
    expect(takeUnusedIndex(state, ETH).ok).toBe(true)
  })

  it('is taken only if it is the index the caller expected, so an address made for an index is never kept for another', () => {
    const state = ok(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, BTC))
    expect(counterOf(ok(takeUnusedIndex(state, BTC, 1)), BTC)).toBe(2)
    expect(takeUnusedIndex(state, BTC, 2)).toEqual({ ok: false, reason: 'moved' })
    expect(takeUnusedIndex(state, BTC, 0)).toEqual({ ok: false, reason: 'moved' })
  })

  it('is refused for a code that is not one, and when the indexes of the code are used up', () => {
    expect(takeUnusedIndex(emptyTriageState(), 'nonsense')).toEqual({ ok: false, reason: 'invalid-code' })
    const spent: TriageState = { ...emptyTriageState(), next: { [BTC]: HARDENED } }
    expect(takeUnusedIndex(spent, BTC)).toEqual({ ok: false, reason: 'exhausted' })
  })
})

describe('the most addresses a payment names to the signer', () => {
  it('is the most the wallet keeps for one code, so every index it keeps can be named', () => {
    expect(MAX_OWN_INDEXES_PER_REQUEST).toBe(MAX_OWN_INDEXES)
  })
})
