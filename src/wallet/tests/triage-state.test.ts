import { describe, expect, it } from 'vitest'
import { MAIN_GROUP_ID, MAX_ADDRESSES, MAX_OWN_INDEXES, TRIAGE_VERSION, allocateGroup, emptyTriageState, setSiteChoice, takeUnusedIndex } from '../address-groups.js'
import type { TriageState } from '../address-groups.js'
import { parseTriageState, salvagedState } from '../triage-state.js'
import type { ParseOptions, ParsedTriage } from '../triage-state.js'
import { BTC, ETH } from './fixtures.js'

/** Accepts what main would build: a canonical https origin or an integration principal over one. */
const options: ParseOptions = { acceptPrincipal: (principal) => /^https:\/\/[a-z0-9.-]+$/.test(principal) || /^integration:https:\/\/[a-z0-9.-]+#[a-z0-9._-]+$/.test(principal) }

function busy (): TriageState {
  let state = emptyTriageState()
  for (const [id, codes] of [['shop', [ETH]], ['forum', [ETH, BTC]]] as const) {
    const made = allocateGroup(state, { id, label: id, codes: [...codes] })
    if (!made.ok) throw new Error(made.reason)
    state = made.state
  }
  for (const choice of [
    { principal: 'https://shop.example', code: ETH, groupId: 'shop' },
    { principal: 'https://forum.example', code: BTC, groupId: 'forum', listId: 'builtin:btc-bip84', accountEntryId: 'builtin:mnemonic', accountId: 'main' },
    { principal: 'integration:https://bank.eth#pay', code: ETH, groupId: MAIN_GROUP_ID }
  ]) {
    const edit = setSiteChoice(state, choice)
    if (!edit.ok) throw new Error(edit.reason)
    state = edit.state
  }
  return state
}

const reload = (state: unknown): ParsedTriage => parseTriageState(JSON.parse(JSON.stringify(state)), options)
const refusal = (raw: unknown): string => {
  const result = parseTriageState(raw, options)
  return result.ok ? 'accepted' : result.reason
}
const edited = (change: (copy: any) => void): unknown => {
  const copy = JSON.parse(JSON.stringify(busy()))
  change(copy)
  return copy
}

function keysOf (value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => keysOf(item, found))
  else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) { found.add(key); keysOf(item, found) }
  }
  return found
}

describe('parseTriageState', () => {
  it('reads back what was written, unchanged', () => {
    const state = busy()
    expect(reload(state)).toEqual({ ok: true, state, dropped: 0 })
    expect(reload(emptyTriageState())).toEqual({ ok: true, state: emptyTriageState(), dropped: 0 })
  })

  it('keeps only derivation state: nothing about which Crypto is active, which list is the default or what is idle', () => {
    const names = [...keysOf(JSON.parse(JSON.stringify(busy())))].filter((key) => !/^[A-Z0-9_]+_\d+_\d+$/.test(key))
    expect(names.sort()).toEqual(['accountEntryId', 'accountId', 'choices', 'code', 'groupId', 'groups', 'id', 'indexes', 'label', 'listId', 'next', 'principal', 'version'])
    expect(Object.keys(JSON.parse(JSON.stringify(busy()))).sort()).toEqual(['choices', 'groups', 'next', 'version'])
  })

  it('reads back the group a site on the main one was given of its own, and refuses one that does not exist or is the main one', () => {
    const state = busy()
    const kept = setSiteChoice(state, { principal: 'https://shop.example', code: ETH, groupId: MAIN_GROUP_ID, ownGroupId: 'shop' })
    if (!kept.ok) throw new Error(kept.reason)
    expect(reload(kept.state)).toEqual({ ok: true, state: kept.state, dropped: 0 })
    expect(setSiteChoice(state, { principal: 'https://shop.example', code: ETH, groupId: MAIN_GROUP_ID, ownGroupId: 'nope' }).ok).toBe(false)
    expect(setSiteChoice(state, { principal: 'https://shop.example', code: ETH, groupId: MAIN_GROUP_ID, ownGroupId: MAIN_GROUP_ID }).ok).toBe(false)
    expect(refusal(JSON.parse(JSON.stringify({ ...kept.state, choices: kept.state.choices.map((choice) => ({ ...choice, ownGroupId: 'gone' })) })))).toBe('unknown-group')
  })

  it('does not alias the file it read', () => {
    const raw = JSON.parse(JSON.stringify(busy()))
    const result = parseTriageState(raw, options)
    raw.groups[0].indexes.ETH_0_1 = 99
    raw.choices.length = 0
    expect(result.ok && result.state).toEqual(busy())
  })

  it.each([
    ['null', null, 'malformed'],
    ['an array', [], 'malformed'],
    ['a string', '{}', 'malformed'],
    ['a version of text', edited((s) => { s.version = '1' }), 'malformed'],
    ['another version', edited((s) => { s.version = 2 }), 'unsupported-version'],
    ['a key of the registry\'s', edited((s) => { s.active = { ETH_0_1: 'builtin:eth' } }), 'malformed'],
    ['a default list', edited((s) => { s.default = { ETH_0_1: 'builtin:eth-metamask' } }), 'malformed'],
    ['a missing section', edited((s) => { delete s.choices }), 'malformed'],
    ['groups that are not a list', edited((s) => { s.groups = {} }), 'malformed'],
    ['no main group', edited((s) => { s.groups = s.groups.filter((group: { id: string }) => group.id !== 'main') }), 'malformed'],
    ['a repeated group id', edited((s) => { s.groups.push({ ...s.groups[1], indexes: {} }) }), 'malformed'],
    ['a group id with capitals', edited((s) => { s.groups[1].id = 'Shop' }), 'malformed'],
    ['a group label with a bidi mark', edited((s) => { s.groups[1].label = 'shop‮' }), 'malformed'],
    ['an extra group field', edited((s) => { s.groups[1].colour = 'red' }), 'malformed'],
    ['a code that is not one', edited((s) => { s.groups[1].indexes.eth = 5 }), 'malformed'],
    ['a negative index', edited((s) => { s.groups[1].indexes.ETH_0_1 = -1 }), 'malformed'],
    ['a fractional index', edited((s) => { s.groups[1].indexes.ETH_0_1 = 1.5 }), 'malformed'],
    ['an index in the hardened range', edited((s) => { s.groups[1].indexes.ETH_0_1 = 2 ** 31 }), 'malformed'],
    ['an index of text', edited((s) => { s.groups[1].indexes.ETH_0_1 = '4' }), 'malformed'],
    ['one index held by two groups', edited((s) => { s.groups[2].indexes.ETH_0_1 = s.groups[1].indexes.ETH_0_1 }), 'shared-index'],
    ['the main group\'s index held by another', edited((s) => { s.groups[1].indexes.ETH_0_1 = s.groups[0].indexes.ETH_0_1 }), 'shared-index'],
    ['a counter of text', edited((s) => { s.next.ETH_0_1 = '9' }), 'malformed'],
    ['a negative counter', edited((s) => { s.next.ETH_0_1 = -3 }), 'malformed'],
    ['a counter past the index space', edited((s) => { s.next.ETH_0_1 = 2 ** 31 + 1 }), 'malformed'],
    ['a choice in a group that is not there', edited((s) => { s.choices[0].groupId = 'ghost' }), 'unknown-group'],
    ['a choice with a bad group id', edited((s) => { s.choices[0].groupId = '../main' }), 'malformed'],
    ['a choice with a code that is not one', edited((s) => { s.choices[0].code = 'eth' }), 'malformed'],
    ['two choices for one principal and code', edited((s) => { s.choices.push({ ...s.choices[0] }) }), 'malformed'],
    ['a choice naming half an account', edited((s) => { delete s.choices[1].accountId }), 'malformed'],
    ['a choice with an extra field', edited((s) => { s.choices[0].active = true }), 'malformed'],
    ['a choice with a list of text that is empty', edited((s) => { s.choices[1].listId = '' }), 'malformed'],
    ['a choice with a principal that is not text', edited((s) => { s.choices[0].principal = 7 }), 'malformed']
  ])('refuses %s', (_name, raw, reason) => {
    expect(refusal(raw)).toBe(reason)
  })

  it('refuses a codes map that carries a prototype key, and never writes through it', () => {
    const raw = JSON.parse('{"version":1,"groups":[{"id":"main","label":"Main","indexes":{"__proto__":3}}],"choices":[],"next":{}}')
    expect(refusal(raw)).toBe('malformed')
    const counters = JSON.parse('{"version":1,"groups":[{"id":"main","label":"Main","indexes":{}}],"choices":[],"next":{"__proto__":3}}')
    expect(refusal(counters)).toBe('malformed')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('refuses a file with more groups, choices or codes than the wallet would ever write', () => {
    const groups = Array.from({ length: 10_001 }, (_, at) => ({ id: at === 0 ? 'main' : `g${String(at)}`, label: 'x', indexes: {} }))
    expect(refusal({ version: 1, groups, choices: [], next: {} })).toBe('malformed')
    const codes = Object.fromEntries(Array.from({ length: 65 }, (_, at) => [`COIN${String(at)}_0_1`, 0]))
    expect(refusal({ version: 1, groups: [{ id: 'main', label: 'Main', indexes: {} }], choices: [], next: codes })).toBe('malformed')
  })

  describe('counters', () => {
    it('raises a counter that is not above the highest index a group holds', () => {
      const low = edited((s) => { s.next.ETH_0_1 = 0 })
      const result = parseTriageState(low, options)
      expect(result.ok && result.state.next[ETH]).toBe(MAX_ADDRESSES + 2)
    })

    it('adds a counter the file left out, and keeps a counter above every index', () => {
      const missing = edited((s) => { delete s.next.BTC_0_1 })
      const high = edited((s) => { s.next.ETH_0_1 = 40 })
      const a = parseTriageState(missing, options)
      const b = parseTriageState(high, options)
      expect(a.ok && a.state.next[BTC]).toBe(MAX_ADDRESSES + 1)
      expect(b.ok && b.state.next[ETH]).toBe(40)
    })

    it('a file that was the output of the edits is already settled', () => {
      const state = busy()
      const settled = reload(state)
      expect(settled.ok && settled.state.next).toEqual(state.next)
    })
  })

  describe('own indexes', () => {
    const withOwn = (): TriageState => {
      let state = busy()
      for (let taken = 0; taken < 3; taken++) {
        const edit = takeUnusedIndex(state, BTC)
        if (!edit.ok) throw new Error(edit.reason)
        state = edit.state
      }
      return state
    }

    it('are read back as they were written, and a file with none reads as before', () => {
      const state = withOwn()
      expect(state.ownIndexes).toEqual({ [BTC]: [MAX_ADDRESSES + 1, MAX_ADDRESSES + 2, MAX_ADDRESSES + 3] })
      const settled = reload(state)
      expect(settled.ok && settled.state).toEqual(state)
      const plain = reload(busy())
      expect(plain.ok && plain.state.ownIndexes).toBeUndefined()
      expect(Object.hasOwn(JSON.parse(JSON.stringify(busy())), 'ownIndexes')).toBe(false)
    })

    it('raise the counter above themselves', () => {
      const low = edited((s) => { s.ownIndexes = { [BTC]: [90] }; s.next[BTC] = 3 })
      const result = parseTriageState(low, options)
      expect(result.ok && result.state.next[BTC]).toBe(91)
    })

    it('are refused when a group holds one, when the list is not ascending, repeats, is empty or is too long, or when the code is not one', () => {
      expect(refusal(edited((s) => { s.ownIndexes = { [BTC]: [MAX_ADDRESSES] } }))).toBe('shared-index')
      expect(refusal(edited((s) => { s.ownIndexes = { [BTC]: [30, 25] } }))).toBe('malformed')
      expect(refusal(edited((s) => { s.ownIndexes = { [BTC]: [30, 30] } }))).toBe('malformed')
      expect(refusal(edited((s) => { s.ownIndexes = { [BTC]: [] } }))).toBe('malformed')
      expect(refusal(edited((s) => { s.ownIndexes = { [BTC]: Array.from({ length: MAX_OWN_INDEXES + 1 }, (_, at) => 30 + at) } }))).toBe('malformed')
      expect(refusal(edited((s) => { s.ownIndexes = { 'NOT A CODE': [30] } }))).toBe('malformed')
      expect(refusal(edited((s) => { s.ownIndexes = { [BTC]: [-1] } }))).toBe('malformed')
      expect(refusal(edited((s) => { s.ownIndexes = { [BTC]: [1.5] } }))).toBe('malformed')
      expect(refusal(edited((s) => { s.ownIndexes = [30] }))).toBe('malformed')
      expect(refusal(edited((s) => { s.ownIndexes = { [BTC]: [30, 31] } }))).toBe('accepted')
    })
  })

  describe('principals', () => {
    it('drops a choice whose principal the check refuses, and counts it', () => {
      const raw = edited((s) => {
        s.choices.push({ principal: 'https://Shop.Example:443/', code: ETH, groupId: 'shop' })
        s.choices.push({ principal: 'chrome-extension://abc', code: ETH, groupId: 'shop' })
      })
      const result = parseTriageState(raw, options)
      expect(result.ok && result.dropped).toBe(2)
      expect(result.ok && result.state.choices.map((choice) => choice.principal)).toEqual(['https://shop.example', 'https://forum.example', 'integration:https://bank.eth#pay'])
    })

    it('drops an internal caller\'s key even when the check accepts everything', () => {
      const raw = edited((s) => { s.choices.push({ principal: 'internal:wallet', code: ETH, groupId: 'shop' }) })
      const result = parseTriageState(raw, { acceptPrincipal: () => true })
      expect(result.ok && result.dropped).toBe(1)
      expect(result.ok && result.state.choices.some((choice) => choice.principal.startsWith('internal:'))).toBe(false)
    })

    it('drops every choice when the check refuses all, and keeps the groups and counters', () => {
      const result = parseTriageState(JSON.parse(JSON.stringify(busy())), { acceptPrincipal: () => false })
      expect(result.ok && result.state.choices).toEqual([])
      expect(result.ok && result.state.groups).toEqual(busy().groups)
      expect(result.ok && result.state.next).toEqual(busy().next)
    })

    it('does not mind where a dropped choice pointed', () => {
      const raw = edited((s) => { s.choices.push({ principal: 'file:///etc/passwd', code: ETH, groupId: 'ghost' }) })
      expect(parseTriageState(raw, options).ok).toBe(true)
    })
  })

  it('is the version the writer writes', () => {
    expect(TRIAGE_VERSION).toBe(1)
    expect(emptyTriageState().version).toBe(TRIAGE_VERSION)
  })
})

describe('salvagedState', () => {
  const file = (over: Record<string, unknown> = {}): unknown => ({
    version: 2,
    groups: [
      { id: 'main', label: 'Main', indexes: { [ETH]: 0, [BTC]: 0 }, colour: 'blue' },
      { id: 'shop', label: 'Shop', indexes: { [ETH]: 20, [BTC]: 20 } },
      { id: 'forum', label: 'Forum', indexes: { [ETH]: 21 } }
    ],
    choices: [{ principal: 'https://shop.example', code: ETH, groupId: 'shop' }],
    next: { [ETH]: 22, [BTC]: 21 },
    ...over
  })

  it('starts over with the main group where the file had it, and every counter above every index the file names', () => {
    const state = salvagedState(file())
    expect(state).toEqual({ version: 1, groups: [{ id: MAIN_GROUP_ID, label: 'Main', indexes: { [ETH]: 0, [BTC]: 0 } }], choices: [], next: { [ETH]: 22, [BTC]: 21 } })
  })

  it('raises a counter the file understates, and takes the index of a group a counter does not cover', () => {
    const state = salvagedState(file({ next: { [ETH]: 3 } }))
    expect(state.next).toEqual({ [ETH]: 22, [BTC]: 21 })
    const grown = allocateGroup(state, { id: 'later', label: 'Later', codes: [ETH] })
    expect(grown.ok && grown.group.indexes[ETH]).toBe(22)
  })

  it('keeps the counter of a code no group holds', () => {
    const state = salvagedState({ version: 3, groups: [], next: { [ETH]: 30 } })
    expect(state.next).toEqual({ [ETH]: 30 })
    expect(state.groups).toEqual([{ id: MAIN_GROUP_ID, label: 'Main', indexes: {} }])
  })

  it('reads indexes and nothing else: a value that is not an index, a code that is not a code, or a shape that is not a file adds nothing', () => {
    const hostile = JSON.parse(`{"version":2,"choices":[],"groups":[
      {"id":"main","indexes":{"${ETH}":-1,"${BTC}":1.5,"__proto__":7,"NOT A CODE":4,"NOSTR_0_1":"x"}},
      {"id":"shop","indexes":{"${ETH}":2147483648}}, "text", {"id":"odd","indexes":[1,2]}, null],
      "next":{"${ETH}":-4,"${BTC}":"many","x y":9,"__proto__":3}}`) as unknown
    expect(salvagedState(hostile)).toEqual(emptyTriageState())
    for (const raw of [null, undefined, 7, 'text', [], { groups: 'no', next: 'no' }]) expect(salvagedState(raw)).toEqual(emptyTriageState())
  })

  it('keeps the own indexes of a file, so the balance goes on reading them, less any a group of the file holds', () => {
    const state = salvagedState(file({ ownIndexes: { [BTC]: [40, 25, 25, 20, 'x'], [ETH]: 'many', 'NOT A CODE': [3] } }))
    expect(state.ownIndexes).toEqual({ [BTC]: [25, 40] })
    expect(state.next[BTC]).toBe(41)
    expect(salvagedState(file()).ownIndexes).toBeUndefined()
  })

  it('is a state the parser accepts as it is', () => {
    const state = salvagedState(file({ ownIndexes: { [BTC]: [30] } }))
    expect(parseTriageState(JSON.parse(JSON.stringify(state)), options)).toMatchObject({ ok: true, state })
  })

  it('is a state the parser accepts as it is, with no own indexes', () => {
    const state = salvagedState(file())
    expect(parseTriageState(JSON.parse(JSON.stringify(state)), options)).toMatchObject({ ok: true, state })
  })
})
