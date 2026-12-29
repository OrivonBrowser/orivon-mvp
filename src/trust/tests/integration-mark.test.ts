import { describe, expect, it } from 'vitest'
import { integrationMarkWords, readIntegrationMark } from '../integration-mark.js'
import type { IntegrationMark, UnjudgedWhy } from '../integration-mark.js'
import type { MarkStyle, ProviderLook } from '../provider-look.js'

const style = (id: string, label: string): MarkStyle => ({ id, label, tone: '#7c3aed', ink: { light: '#4c1d95', dark: '#ddd6fe' }, icon: undefined, note: undefined })
const look = (level: 1 | 2 | 3 | 4, extra: Partial<ProviderLook> = {}): ProviderLook => ({ by: 'Attila', level, graded: undefined, added: style('audited', 'Audited'), ...extra })

describe('integrationMarkWords: what a mark says and whose word it is', () => {
  it.each([
    [4, 'Web3'],
    [3, 'Web2.5'],
    [2, 'Web2.5'],
    [1, 'Web2']
  ] as const)('names the level %s as %s and the provider that gave it', (level, label) => {
    expect(integrationMarkWords({ level, by: 'Attila' })).toBe(`Integration level ${String(level)} (${label}), judged by Attila`)
  })

  it('says no provider has judged the integration when none has, and why when that helps', () => {
    const words = (why: UnjudgedWhy): string => integrationMarkWords({ level: null, why })
    expect(words('no-score')).toBe('No Web3 Score provider has judged this integration')
    expect(words('no-identity')).toBe('No Web3 Score provider has judged this integration')
    expect(words('asking')).toBe('No Web3 Score provider has judged this integration yet: the providers are still being asked')
    expect(words('no-answer')).toBe('No Web3 Score provider has judged this integration: none could be reached')
    expect(words('no-provider')).toBe('No Web3 Score provider has judged this integration: no Web3 Score provider is chosen')
    expect(integrationMarkWords({ level: null })).toBe('No Web3 Score provider has judged this integration')
  })

  it('names the wording the provider gave the graded mark and the mark it added', () => {
    const restyled = integrationMarkWords({ level: 4, by: 'Attila', look: look(4, { graded: style('web3', 'Trusted') }) })
    expect(restyled).toBe('Integration level 4 (Web3), judged by Attila (its mark: Trusted), marked Audited')
    expect(integrationMarkWords({ level: 4, by: 'Attila', look: look(4, { graded: style('web3', 'Web3') }) })).toBe('Integration level 4 (Web3), judged by Attila, marked Audited')
  })

  it('ends with what the providers warn of, for a judged integration and for one nobody judged', () => {
    expect(integrationMarkWords({ level: 1, by: 'Attila', warning: 'Warning: malware (Attila)' })).toBe('Integration level 1 (Web2), judged by Attila · Warning: malware (Attila)')
    expect(integrationMarkWords({ level: null, why: 'no-score', warning: 'Warning: drainer (Kann)' })).toBe('No Web3 Score provider has judged this integration · Warning: drainer (Kann)')
  })
})

describe('readIntegrationMark: a mark that crossed a process boundary', () => {
  const good: IntegrationMark = { level: 3, by: 'Attila', look: look(3), warning: 'Warning: malware (Attila)' }

  it('reads a mark back whole', () => {
    expect(readIntegrationMark(good)).toEqual(good)
    expect(readIntegrationMark({ level: null, why: 'asking' })).toEqual({ level: null, why: 'asking' })
    expect(readIntegrationMark(JSON.parse(JSON.stringify(good)))).toEqual(good)
  })

  it.each([
    ['nothing', undefined],
    ['a string', 'Web3'],
    ['an array', []],
    ['a level outside the scale', { level: 5, by: 'Attila' }],
    ['a level that is not a number', { level: '4', by: 'Attila' }],
    ['a judged level with no provider', { level: 4 }],
    ['a provider name with a control character', { level: 4, by: 'Att‮ila' }],
    ['an unjudged mark with a reason it does not know', { level: null, why: 'because' }],
    ['an unjudged mark with no reason', { level: null }],
    ['a warning that is not text', { level: 4, by: 'Attila', warning: 7 }],
    ['a warning with a bidirectional control', { level: 4, by: 'Attila', warning: 'a‮b' }]
  ])('reads %s as no mark', (_name, value) => {
    expect(readIntegrationMark(value)).toBeUndefined()
  })

  it('drops a look that is not exactly a look, or speaks for another level or provider, and keeps the mark in Orivon\'s own', () => {
    expect(readIntegrationMark({ level: 3, by: 'Attila', look: { ...look(3), added: { ...style('audited', 'Audited'), tone: 'red' } } })).toEqual({ level: 3, by: 'Attila' })
    expect(readIntegrationMark({ level: 3, by: 'Attila', look: look(4) })).toEqual({ level: 3, by: 'Attila' })
    expect(readIntegrationMark({ level: 3, by: 'Attila', look: look(3, { by: 'Kann' }) })).toEqual({ level: 3, by: 'Attila' })
  })

  it('keeps nothing it does not name', () => {
    expect(Object.keys(readIntegrationMark({ level: 2, by: 'Attila', css: 'x', html: '<b>' }) ?? {})).toEqual(['level', 'by'])
  })
})
