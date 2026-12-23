// An optional use a reach rule refuses is left off the integration; one it cannot do without refuses the whole integration, with what it was refused for before. The rules are the real ones
// (`reach-checks.ts`), read over the real definitions of the wallet's Ethereum codes.
import { describe, expect, it } from 'vitest'
import { INTEGRATION_TYPES } from '../../../contracts/index.js'
import type { Integration } from '../../../contracts/index.js'
import { checkDeclaration, judgedUses } from '../install-plan.js'
import { ruleOfThisVersion, typeWords } from '../install-refusals.js'
import type { Refusal } from '../install-refusals.js'
import { judgeUses, refusedWholeWords } from '../left-off-uses.js'
import type { PlannedUse } from '../planned-uses.js'
import { plannedUses } from '../planned-uses.js'
import { installReachRefusals } from '../reach-checks.js'
import { groupRowsOf } from '../use-groups.js'
import { standardsWith, withUses } from './plan-support.js'
import { ORIGIN } from './support.js'

const standards = standardsWith([])
const KEYS = 'ETH_0_1'
const SEND = 'ETH_NET_0_1'
const READ = 'ETH_NET_0_1_READONLY'

const resolver = (...uses: Array<string | { code: string, optional?: boolean }>): Integration =>
  withUses<Integration>({ type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.demo'], entry: 'names.html' }, ...uses)
const judged = (declaration: Integration): ReturnType<typeof judgedUses> => judgedUses(declaration, plannedUses(declaration, standards), standards.view)
const codes = (uses: ReadonlyArray<{ readonly code: string }>): string[] => uses.map((use) => use.code)

describe('a resolver that declares the signing and the broadcast of Ethereum', () => {
  it('is refused them by the rules of this build, as one whose uses are required', () => {
    const declaration = resolver(READ, KEYS, SEND)
    expect(checkDeclaration(declaration, { origin: ORIGIN, entries: [], standards, revocationFor: () => undefined }).map((refusal) => refusal.code)).toContain('sends-out')
  })

  it('leaves both off when both are optional, and keeps the read it cannot do without', () => {
    const result = judged(resolver(READ, { code: KEYS, optional: true }, { code: SEND, optional: true }))
    expect(result.refusals).toEqual([])
    expect(codes(result.uses)).toEqual([READ])
    expect(result.leftOff).toEqual([
      { code: KEYS, words: 'A rule of this version refuses ETH_0_1 to a name resolution.' },
      { code: SEND, words: 'A rule of this version refuses ETH_NET_0_1 to a name resolution.' }
    ])
  })

  it('leaves off only the optional one of a pair when the other is required, since that is all the refusal is about', () => {
    // The keys are what the rules refuse a resolver (`egress-keys`, `reach-checks.ts:73`), alone as well as beside the broadcast: the optional key use is the one left off, whichever is required beside it.
    expect(judged(resolver(READ, { code: KEYS, optional: true }, SEND))).toMatchObject({ refusals: [], leftOff: [{ code: KEYS }] })
    expect(codes(judged(resolver(READ, { code: KEYS, optional: true }, SEND)).uses)).toEqual([READ, SEND])
  })

  it('refuses the whole integration, leaving nothing off, when the key use is required and the broadcast beside it is the optional one: the rule about the keys remains once it is gone', () => {
    const result = judged(resolver(READ, KEYS, { code: SEND, optional: true }))
    expect(result.leftOff).toEqual([])
    expect(result.refusals.map((refusal) => refusal.code)).toEqual(expect.arrayContaining(['egress-keys', 'sends-out']))
    expect(codes(result.uses)).toEqual([READ, KEYS, SEND])
  })

  it('refuses the whole integration, with every refusal it had, when the uses are required', () => {
    const declaration = resolver(READ, KEYS, SEND)
    const uses = plannedUses(declaration, standards)
    const result = judgedUses(declaration, uses, standards.view)
    expect(result.leftOff).toEqual([])
    expect(result.uses).toBe(uses)
    expect(result.refusals).toEqual(installReachRefusals(declaration, uses, standards.view))
    expect(result.refusals.length).toBeGreaterThan(0)
  })

  it('refuses the whole integration, leaving nothing off, when the refusal is about uses it cannot do without and its optional use is another', () => {
    const declaration = resolver(READ, KEYS, SEND, { code: 'BTC_NET_0_1_READONLY', optional: true })
    const uses = plannedUses(declaration, standards)
    const result = judgedUses(declaration, uses, standards.view)
    expect(result.leftOff).toEqual([])
    expect(result.uses).toBe(uses)
    expect(result.refusals).toEqual(installReachRefusals(declaration, uses, standards.view))
  })

  it('leaves alone an optional use no rule refuses', () => {
    const declaration = resolver(READ, { code: 'ETH_NET_0_1_READONLY', optional: true })
    expect(judged(declaration)).toMatchObject({ leftOff: [], refusals: [] })
  })
})

describe('the words of a left-off use', () => {
  it('are the words a start says of a use a rule of that version refuses, with the kind of the integration', () => {
    expect(ruleOfThisVersion('name-resolution', 'ETH_0_1')).toBe('A rule of this version refuses ETH_0_1 to a name resolution.')
    expect(ruleOfThisVersion('account', 'LLM_0_1')).toBe('A rule of this version refuses LLM_0_1 to an account.')
  })

  it('are one sentence for every type, whoever says it: the install that leaves the use off, and the rows of an integration refused whole for a rule about it', () => {
    for (const type of INTEGRATION_TYPES) {
      const kind = typeWords(type)
      const sentence = `A rule of this version refuses ETH_0_1 to ${/^[aeiou]/i.test(kind) ? 'an' : 'a'} ${kind}.`
      expect(ruleOfThisVersion(type, 'ETH_0_1'), type).toBe(sentence)
      const use = { code: 'ETH_0_1', optional: true } as PlannedUse
      const refuse = (considered: readonly PlannedUse[]): readonly Refusal[] => considered.includes(use) ? [{ code: 'egress-keys', words: 'refused' }] : []
      expect(judgeUses({ type }, [use], refuse).leftOff, type).toEqual([{ code: 'ETH_0_1', words: sentence }])
      expect(refusedWholeWords({ type }, [use], refuse([use]), refuse), type).toEqual([{ code: 'ETH_0_1', words: sentence }])
    }
  })
})

describe('the switches of a use a rule would leave off', () => {
  const declaration = resolver(READ, { code: KEYS, optional: true }, { code: SEND, optional: true })
  const planned = plannedUses(declaration, standards)
  const WORDS = 'A rule of this version refuses ETH_0_1 to a name resolution.'

  it('are no switch while the record does not hold the use, and say which rule leaves it off', () => {
    const rows = groupRowsOf(declaration, planned, [], false, standards.view).get(KEYS) ?? []
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => !row.switchable && !row.on && row.leftOff === WORDS)).toBe(true)
  })

  it('stay marked left off of an installed integration whose record holds the use, whatever its groups: a group it holds can be switched off, one it does not hold cannot be switched on', () => {
    const first = (groupRowsOf(declaration, planned, [], false, standards.view).get(KEYS) ?? [])[0]?.id ?? ''
    const rows = groupRowsOf(declaration, planned, [{ code: KEYS, groups: [first] }], false, standards.view).get(KEYS) ?? []
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.leftOff === WORDS)).toBe(true)
    expect(rows.filter((row) => row.on || row.switchable).map((row) => row.id)).toEqual([first])
    expect(rows.find((row) => row.id === first)).toMatchObject({ on: true, switchable: true })
  })

  it('are judged one use at a time for a built-in, which no install added: none is marked left off, the broadcast is a switch the person may turn on, and the keys are none (a rule refuses them to a resolver alone, `reach-checks.ts:73`)', () => {
    for (const held of [[], [{ code: KEYS, groups: [] }]]) {
      const keys = groupRowsOf(declaration, planned, held, true, standards.view).get(KEYS) ?? []
      expect(keys.length).toBeGreaterThan(0)
      expect(keys.every((row) => row.leftOff === undefined && !row.switchable)).toBe(true)
      const send = groupRowsOf(declaration, planned, held, true, standards.view).get(SEND) ?? []
      expect(send.length).toBeGreaterThan(0)
      expect(send.every((row) => row.leftOff === undefined && row.switchable)).toBe(true)
    }
  })
})

describe('a Crypto that declares a test network closed to sites', () => {
  const crypto = (code: string): Integration =>
    withUses<Integration>({ type: 'crypto', id: 'eth', name: 'Eth', codes: [KEYS], entry: 'eth.js', hosting: 'worker' }, { code, optional: true })

  it('is judged on it as on the network of Ethereum: its groups are planned, and the same rule leaves the same use off', () => {
    const sepolia = plannedUses(crypto('SEPOLIA_NET_0_1'), standards)
    const mainnet = plannedUses(crypto(SEND), standards)
    expect(sepolia.map((use) => use.groups.map((group) => group.id))).toEqual([['read', 'broadcast']])
    expect(judged(crypto('SEPOLIA_NET_0_1')).leftOff.map((use) => use.words.replace('SEPOLIA_NET_0_1', SEND))).toEqual(judged(crypto(SEND)).leftOff.map((use) => use.words))
    expect(judged(crypto('SEPOLIA_NET_0_1')).refusals).toEqual(judged(crypto(SEND)).refusals)
    expect(mainnet.map((use) => use.groups.map((group) => group.id))).toEqual([['read', 'broadcast']])
  })
})
