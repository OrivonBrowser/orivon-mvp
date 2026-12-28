import { describe, expect, it } from 'vitest'
import { integrationKnownOf, integrationWarningsOf, mixedVerdict, mixVerdicts } from '../score-mix.js'
import type { Evaluation, ProviderVerdict, ScoreWarning } from '../score-provider.js'

const evaluation = (level: number, extra: Pick<Evaluation, 'warnings' | 'security' | 'mark'> = {}): Evaluation => ({
  id: 'sha256:' + 'a'.repeat(64),
  name: 'App',
  version: undefined,
  evaluated: '2026-10-03',
  trustlessity: { level, privacy: false },
  summary: undefined,
  operations: [],
  connections: [],
  evidence: [],
  names: [],
  ...extra
})

const judged = (by: string, level: number, extra: Pick<Evaluation, 'warnings' | 'security' | 'mark'> = {}): ProviderVerdict => ({ status: 'judged', provider: { name: by, address: `https://${by}.example/score` }, evaluation: evaluation(level, extra) })
const warns = (...kinds: Array<ScoreWarning['kind']>): Pick<Evaluation, 'warnings'> => ({ warnings: kinds.map((kind) => ({ kind, note: undefined })) })
const secure = (level: number, note?: string): Pick<Evaluation, 'security'> => ({ security: { level, note } })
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

  it('unlocks nothing while any provider warns, whichever it is and whatever level the first judged', () => {
    expect(mixVerdicts([judged('Attila', 4, warns('phishing')), judged('Kann', 4)], true).unlock).toBe(false)
    expect(mixVerdicts([judged('Attila', 4), judged('Kann', 4, warns('drainer'))], true).unlock).toBe(false)
    expect(mixVerdicts([unreachable('Attila'), judged('Kann', 4, warns('malware'))], true).unlock).toBe(false)
    expect(mixVerdicts([judged('Attila', 4, warns('web2'))], false).unlock).toBe(false)
    expect(mixVerdicts([judged('Attila', 4, warns('other'))], true).shown).toEqual({ level: 4, by: 'Attila' })
  })

  it('waits for a provider still being asked, which may yet warn, but not for one that could not be reached', () => {
    expect(mixVerdicts([judged('Attila', 4), pending('Kann')], true).unlock).toBe(false)
    expect(mixVerdicts([judged('Attila', 4), pending('Kann')], false).unlock).toBe(true)
    expect(mixVerdicts([judged('Attila', 4), unreachable('Kann'), noScore('Mira')], true).unlock).toBe(true)
  })

  it('carries no warning and no security level while no evaluation gives one', () => {
    const mix = mixVerdicts([judged('Attila', 4)], true)
    expect(mix.warnings).toEqual([])
    expect(mix.security).toBeNull()
  })
})

describe('mixVerdicts: warnings are a union named by provider', () => {
  it('lists every provider\'s warnings in the order of the providers, each named', () => {
    const mix = mixVerdicts([judged('Attila', 4, warns('phishing', 'drainer')), noScore('Kann'), judged('Mira', 2, { warnings: [{ kind: 'malware', note: 'Ships a miner.' }] })], true)
    expect(mix.warnings).toEqual([
      { by: 'Attila', kind: 'phishing' },
      { by: 'Attila', kind: 'drainer' },
      { by: 'Mira', kind: 'malware', note: 'Ships a miner.' }
    ])
  })

  it('shows a warning of a provider whose level is not the one shown', () => {
    const mix = mixVerdicts([judged('Attila', 4), judged('Kann', 1, warns('phishing'))], true)
    expect(mix.shown).toEqual({ level: 4, by: 'Attila' })
    expect(mix.warnings).toEqual([{ by: 'Kann', kind: 'phishing' }])
  })

  it('reads only the first provider with mixing off', () => {
    expect(mixVerdicts([judged('Attila', 4), judged('Kann', 1, warns('phishing'))], false).warnings).toEqual([])
    expect(mixVerdicts([judged('Attila', 4, warns('phishing')), judged('Kann', 1)], false).warnings).toEqual([{ by: 'Attila', kind: 'phishing' }])
  })

  it('has none from a provider that did not judge the page', () => {
    expect(mixVerdicts([unreachable('Attila'), pending('Kann'), noScore('Mira')], true).warnings).toEqual([])
  })
})

describe('mixVerdicts: Security, the lowest wins', () => {
  it('is the lowest level any provider gave, named, with how many gave one', () => {
    const mix = mixVerdicts([judged('Attila', 4, secure(4)), judged('Kann', 4, secure(2, 'Unaudited admin key.')), judged('Mira', 4, secure(3))], true)
    expect(mix.security).toEqual({ by: 'Kann', level: 2, note: 'Unaudited admin key.', answered: 3 })
  })

  it('names the first provider in the order when two give the lowest level', () => {
    expect(mixVerdicts([judged('Attila', 4, secure(3)), judged('Kann', 4, secure(2)), judged('Mira', 4, secure(2))], true).security).toMatchObject({ by: 'Kann', level: 2 })
  })

  it('counts only providers that gave a level, and a level from one provider alone is that provider\'s', () => {
    const mix = mixVerdicts([judged('Attila', 4), unreachable('Kann'), judged('Mira', 3, secure(3))], true)
    expect(mix.security).toEqual({ by: 'Mira', level: 3, answered: 1 })
  })

  it('reads a level from a provider whose trustlessity level is not the one shown', () => {
    expect(mixVerdicts([judged('Attila', 4, secure(4)), judged('Kann', 1, secure(1))], true).security).toMatchObject({ by: 'Kann', level: 1, answered: 2 })
  })

  it('reads only the first provider with mixing off', () => {
    expect(mixVerdicts([judged('Attila', 4, secure(4)), judged('Kann', 4, secure(1))], false).security).toEqual({ by: 'Attila', level: 4, answered: 1 })
  })

  it('does not change what is unlocked', () => {
    expect(mixVerdicts([judged('Attila', 4, secure(1))], true).unlock).toBe(true)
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

  it('lists the hashes a provider that judged lists as name calls, and no key for one that lists none', () => {
    const CALL = `sha256:${'0a'.repeat(32)}`
    const listing: ProviderVerdict = { status: 'judged', provider: { name: 'Attila', address: 'https://Attila.example/score' }, evaluation: { ...evaluation(3), nameCalls: [CALL] } }
    expect(mixVerdicts([listing, judged('Kann', 3)], true).providers).toEqual([
      { name: 'Attila', first: true, says: { level: 3 }, nameCalls: [CALL] },
      { name: 'Kann', first: false, says: { level: 3 } }
    ])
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

describe('integrationKnownOf: what the providers last settled about one integration', () => {
  it('is the first provider in the order that judged it, named, whatever the later ones said', () => {
    expect(integrationKnownOf([judged('Attila', 3), judged('Kann', 1)])).toMatchObject({ level: 3, by: 'Attila' })
    expect(integrationKnownOf([judged('Attila', 3), judged('Kann', 1)])?.by).toBe('Attila')
  })

  it('falls to the next provider that judged it when the first settled nothing, and is nothing when none did', () => {
    expect(integrationKnownOf([noScore('Attila'), unreachable('Kann'), judged('Third', 2)])).toMatchObject({ level: 2, by: 'Third' })
    expect(integrationKnownOf([noScore('Attila'), unreachable('Kann'), pending('Third')])).toBeUndefined()
    expect(integrationKnownOf([])).toBeUndefined()
  })

  it('carries the mark of the provider that is shown, never one a later provider named', () => {
    expect(integrationKnownOf([judged('Attila', 4, { mark: 'audited' }), judged('Kann', 4, { mark: 'kann-seal' })])?.mark).toBe('audited')
    expect(integrationKnownOf([judged('Attila', 4), judged('Kann', 4, { mark: 'kann-seal' })])).not.toHaveProperty('mark')
  })

  it('keeps every provider\'s warnings, each named, and the lowest Security level, as a website does', () => {
    const known = integrationKnownOf([judged('Attila', 4, { ...warns('malware'), ...secure(3) }), judged('Kann', 3, { ...warns('drainer'), ...secure(1, 'reads keys') })])
    expect(known?.warnings).toEqual([{ by: 'Attila', kind: 'malware' }, { by: 'Kann', kind: 'drainer' }])
    expect(known?.security).toEqual({ by: 'Kann', level: 1, note: 'reads keys', answered: 2 })
  })

  it('has no warning and no Security level when no provider gave one', () => {
    expect(integrationKnownOf([judged('Attila', 2)])).toEqual({ level: 2, by: 'Attila', address: 'https://Attila.example/score', warnings: [], security: null })
  })

  it('names the address of the provider that is shown, which is where its marks are looked up', () => {
    expect(integrationKnownOf([noScore('Attila'), judged('Kann', 3)])?.address).toBe('https://Kann.example/score')
  })

  it('shows a warning from a provider that judged the integration lower than the one shown', () => {
    const known = integrationKnownOf([judged('Attila', 4), judged('Kann', 1, warns('phishing'))])
    expect(known).toMatchObject({ level: 4, by: 'Attila' })
    expect(known?.warnings).toEqual([{ by: 'Kann', kind: 'phishing' }])
  })

  it('knows no level while the first provider in the order is still being asked, whatever a later one judged', () => {
    expect(integrationKnownOf([judged('Kann', 4)], true)).toBeUndefined()
    expect(integrationKnownOf([judged('Kann', 4, warns('phishing')), judged('Third', 1)], true)).toBeUndefined()
    expect(integrationKnownOf([judged('Kann', 4)], false)).toMatchObject({ level: 4, by: 'Kann' })
    expect(integrationKnownOf([judged('Kann', 4)])).toMatchObject({ level: 4, by: 'Kann' })
  })
})

describe('integrationWarningsOf: what the providers that judged it warn of, whether or not the first has answered', () => {
  it('keeps a later provider\'s warning while the first is still being asked, as a page does', () => {
    const settled = [judged('Kann', 4, warns('phishing')), judged('Third', 1, warns('malware'))]
    expect(integrationWarningsOf(settled)).toEqual([{ by: 'Kann', kind: 'phishing' }, { by: 'Third', kind: 'malware' }])
    expect(mixVerdicts([pending('Attila'), ...settled], true).warnings).toEqual(integrationWarningsOf(settled))
  })

  it('is every judged provider\'s warning, named, and nothing from a provider that did not judge it', () => {
    expect(integrationWarningsOf([judged('Attila', 4, warns('malware')), noScore('Kann'), unreachable('Mira'), judged('Zed', 2, { warnings: [{ kind: 'drainer', note: 'takes funds' }] })]))
      .toEqual([{ by: 'Attila', kind: 'malware' }, { by: 'Zed', kind: 'drainer', note: 'takes funds' }])
  })

  it('is nothing when no provider warns, judged none, or there is none', () => {
    expect(integrationWarningsOf([judged('Kann', 4)])).toEqual([])
    expect(integrationWarningsOf([noScore('Kann'), pending('Third')])).toEqual([])
    expect(integrationWarningsOf([])).toEqual([])
  })
})
