import { describe, expect, it } from 'vitest'
import { mixedVerdict, mixVerdicts } from '../score-mix.js'
import type { Evaluation, ProviderVerdict } from '../score-provider.js'

const evaluation = (level: number): Evaluation => ({
  id: 'sha256:' + 'a'.repeat(64),
  name: 'App',
  version: undefined,
  evaluated: '2026-10-03',
  trustlessity: { level, privacy: false },
  summary: undefined,
  operations: [],
  connections: [],
  evidence: [],
  names: []
})

const judged = (by: string, level: number): ProviderVerdict => ({ status: 'judged', provider: { name: by, address: `https://${by}.example/score` }, evaluation: evaluation(level) })
const noScore = (by: string): ProviderVerdict => ({ status: 'no-score', provider: { name: by, address: `https://${by}.example/score` } })
const unreachable = (by: string): ProviderVerdict => ({ status: 'unreachable', address: `https://${by}.example/score`, reason: 'down' })
const pending = (by: string): ProviderVerdict => ({ status: 'pending', address: `https://${by}.example/score` })

describe('mixVerdicts: the level to show', () => {
  it('shows the first provider in the order that judged the page, and names it', () => {
    const mix = mixVerdicts([judged('Attila', 4), judged('Kann', 2)], true)
    expect(mix.shown).toEqual({ level: 4, by: 'Attila' })
  })

  it('falls to the next provider that judged it when the first could not be reached, or has no score, or is still being asked', () => {
    for (const first of [unreachable('Attila'), noScore('Attila'), pending('Attila')]) {
      expect(mixVerdicts([first, judged('Kann', 2)], true).shown, first.status).toEqual({ level: 2, by: 'Kann' })
    }
  })

  it('shows nothing when no provider judged the page, and when there is no provider', () => {
    expect(mixVerdicts([noScore('Attila'), unreachable('Kann')], true).shown).toBeNull()
    expect(mixVerdicts([], true).shown).toBeNull()
  })

  it('asks only the first provider when mixing is off, so a later provider never shows a level', () => {
    const second = [unreachable('Attila'), judged('Kann', 2)]
    expect(mixVerdicts(second, false).shown).toBeNull()
    expect(mixVerdicts([judged('Attila', 3), judged('Kann', 2)], false).shown).toEqual({ level: 3, by: 'Attila' })
  })
})

describe('mixVerdicts: who agrees', () => {
  it('names the other providers that judged the same level as agreeing and those that judged another as disagreeing', () => {
    const mix = mixVerdicts([judged('Attila', 3), judged('Kann', 3), judged('Mira', 1), noScore('Zed')], true)
    expect(mix.agreeing).toEqual(['Kann'])
    expect(mix.disagreeing).toEqual([{ by: 'Mira', level: 1 }])
  })

  it('has no one agreeing or disagreeing with a single provider, nor with mixing off', () => {
    expect(mixVerdicts([judged('Attila', 3)], true)).toMatchObject({ agreeing: [], disagreeing: [] })
    expect(mixVerdicts([judged('Attila', 3), judged('Kann', 1)], false)).toMatchObject({ agreeing: [], disagreeing: [] })
  })

  it('compares with the provider shown, not with the first', () => {
    const mix = mixVerdicts([unreachable('Attila'), judged('Kann', 2), judged('Mira', 2), judged('Zed', 4)], true)
    expect(mix.shown).toEqual({ level: 2, by: 'Kann' })
    expect(mix.agreeing).toEqual(['Mira'])
    expect(mix.disagreeing).toEqual([{ by: 'Zed', level: 4 }])
  })
})

describe('mixVerdicts: what may be unlocked', () => {
  it('unlocks only when the first provider in the order judged Level 4', () => {
    expect(mixVerdicts([judged('Attila', 4), judged('Kann', 2)], true).unlock).toBe(true)
    expect(mixVerdicts([judged('Attila', 4)], true).unlock).toBe(true)
    expect(mixVerdicts([judged('Attila', 3), judged('Kann', 4)], true).unlock).toBe(false)
  })

  it('does not unlock on a Level 4 from a later provider while the first is unreachable, pending or has no score', () => {
    for (const first of [unreachable('Attila'), noScore('Attila'), pending('Attila')]) {
      const mix = mixVerdicts([first, judged('Kann', 4)], true)
      expect(mix.shown, first.status).toEqual({ level: 4, by: 'Kann' })
      expect(mix.unlock, first.status).toBe(false)
    }
  })

  it('decides the same with mixing off', () => {
    expect(mixVerdicts([judged('Attila', 4), judged('Kann', 1)], false).unlock).toBe(true)
    expect(mixVerdicts([unreachable('Attila'), judged('Kann', 4)], false).unlock).toBe(false)
  })

  it('carries no warning and no security level while no evaluation can', () => {
    const mix = mixVerdicts([judged('Attila', 4)], true)
    expect(mix.warnings).toEqual([])
    expect(mix.security).toBeNull()
  })
})

describe('mixVerdicts: the first provider still being asked', () => {
  it('says so while the first is pending, even when a later one has answered', () => {
    expect(mixVerdicts([pending('Attila'), judged('Kann', 2)], true).pendingFirst).toBe(true)
    expect(mixVerdicts([pending('Attila')], false).pendingFirst).toBe(true)
  })

  it('does not say so once the first answered, however it answered', () => {
    for (const first of [judged('Attila', 2), noScore('Attila'), unreachable('Attila')]) {
      expect(mixVerdicts([first, pending('Kann')], true).pendingFirst, first.status).toBe(false)
    }
  })
})

describe('mixVerdicts: every provider, in the person\'s order', () => {
  it('lists each provider with what it said, the first marked', () => {
    const mix = mixVerdicts([judged('Attila', 4), noScore('Kann'), unreachable('Mira'), pending('Zed'), judged('Ola', 2)], true)
    expect(mix.providers).toEqual([
      { name: 'Attila', first: true, says: { level: 4 } },
      { name: 'Kann', first: false, says: 'not-judged' },
      { name: 'https://Mira.example/score', first: false, says: 'no-answer' },
      { name: 'https://Zed.example/score', first: false, says: 'asking' },
      { name: 'Ola', first: false, says: { level: 2 } }
    ])
  })

  it('names a provider that has not told its name by the name the registry gives it, and by its address when that is not given', () => {
    const mix = mixVerdicts([judged('Attila', 4), unreachable('Mira'), pending('Zed')], true, ['Attila', 'Mira the second'])
    expect(mix.providers.map((row) => row.name)).toEqual(['Attila', 'Mira the second', 'https://Zed.example/score'])
  })

  it('reads a page no provider could assess as not judged', () => {
    const mix = mixVerdicts([{ status: 'not-assessable', address: 'https://a.example/score' }], true, ['Attila'])
    expect(mix.providers).toEqual([{ name: 'Attila', first: true, says: 'not-judged' }])
  })

  it('lists only the first provider with mixing off, and none when there is none', () => {
    expect(mixVerdicts([judged('Attila', 4), judged('Kann', 2)], false).providers).toEqual([{ name: 'Attila', first: true, says: { level: 4 } }])
    expect(mixVerdicts([], true).providers).toEqual([])
    expect(mixVerdicts([{ status: 'off' }], true).providers).toEqual([])
  })
})

describe('mixedVerdict: the one verdict a surface shows', () => {
  it('is the verdict of the provider shown, with the first provider\'s verdict beside it', () => {
    const first = unreachable('Attila')
    const second = judged('Kann', 2)
    const mixed = mixedVerdict([first, second], true)
    expect(mixed.verdict).toBe(second)
    expect(mixed.first).toBe(first)
    expect(mixed.mix.shown).toEqual({ level: 2, by: 'Kann' })
  })

  it('says no provider is chosen when there is none', () => {
    expect(mixedVerdict([], true)).toMatchObject({ verdict: { status: 'off' }, first: { status: 'off' }, mix: { shown: null, unlock: false, pendingFirst: false } })
  })

  it('is the first provider\'s verdict alone when mixing is off', () => {
    const first = unreachable('Attila')
    expect(mixedVerdict([first, judged('Kann', 2)], false).verdict).toBe(first)
  })

  it('prefers a lookup still under way, then a provider that has no score, then one that could not be reached, when none judged', () => {
    expect(mixedVerdict([unreachable('A'), pending('B'), noScore('C')], true).verdict.status).toBe('pending')
    expect(mixedVerdict([unreachable('A'), noScore('C')], true).verdict).toEqual(noScore('C'))
    expect(mixedVerdict([unreachable('A'), unreachable('B')], true).verdict).toEqual(unreachable('A'))
  })

  it('keeps a page no provider could assess as not assessable', () => {
    const notAssessable: ProviderVerdict = { status: 'not-assessable', address: 'https://a.example/score' }
    expect(mixedVerdict([notAssessable, { status: 'not-assessable', address: 'https://b.example/score' }], true).verdict).toBe(notAssessable)
  })
})
