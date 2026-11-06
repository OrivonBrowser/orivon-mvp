import { describe, expect, it } from 'vitest'
import { shieldLabel, web3Mark } from '../web3-shield.js'
import type { Web3Score } from '../../main/browsing/site-trust.js'

// Only the pure text this module produces is unit-tested here -- the DOM
// side (web3Shield/paintShield/paintMark) has no test harness in this
// renderer directory (no DOM unit tests are planned; see vitest.config.ts),
// and is exercised by the e2e suite instead, the same split every other
// renderer module in this tree already follows.

function score (overrides: Partial<Web3Score> = {}): Web3Score {
  return { level: 1, overridden: false, judgedBy: undefined, disagreeing: [], warnings: [], pending: false, asking: false, delivery: 1, deliveryOverridden: false, localDev: false, unscored: false, unprotected: false, server: undefined, noProvider: false, unreachable: false, markPending: false, ...overrides }
}

describe('web3Mark', () => {
  it('is Web2 at Level 1, Web2.5 at Levels 2 and 3, Web3 at Level 4', () => {
    expect(([1, 2, 3, 4] as const).map((level) => web3Mark(level))).toEqual(['Web2', 'Web2.5', 'Web2.5', 'Web3'])
  })

  it('is Web? at Level 2 while no provider has scored the site, and unchanged at every other level', () => {
    expect(web3Mark(2, true)).toBe('Web?')
    expect(([1, 3, 4] as const).map((level) => web3Mark(level, true))).toEqual(['Web2', 'Web2.5', 'Web3'])
  })
})

describe('web3Mark, for a page over plain HTTP', () => {
  it('is Unprotected at Level 1 and nowhere else', () => {
    expect(web3Mark(1, false, true)).toBe('Unprotected')
    expect(([2, 3, 4] as const).map((level) => web3Mark(level, false, true))).toEqual(['Web2.5', 'Web2.5', 'Web3'])
    expect(web3Mark(1)).toBe('Web2')
  })
})

describe('shieldLabel', () => {
  it('is the bare "Web3 Score" when there is nothing to show', () => {
    expect(shieldLabel(null)).toBe('Web3 Score')
  })

  it('names the level and its mark', () => {
    expect(shieldLabel(score({ level: 1 }))).toBe('Website level 1 (Web2)')
    expect(shieldLabel(score({ level: 2 }))).toBe('Website level 2 (Web2.5)')
    expect(shieldLabel(score({ level: 3 }))).toBe('Website level 3 (Web2.5)')
    expect(shieldLabel(score({ level: 4 }))).toBe('Website level 4 (Web3)')
  })

  it('says an unprotected page came over plain HTTP, and from which server', () => {
    expect(shieldLabel(score({ level: 1, unprotected: true, server: 'bisq.org' }))).toBe('Website level 1 (Unprotected): loaded over plain HTTP from bisq.org, so anyone on the network could have changed it')
  })

  it('says a Level 2 site has no Web3 Score yet, marked Web?', () => {
    expect(shieldLabel(score({ level: 2, unscored: true }))).toBe('Website level 2 (Web?): no Web3 Score for this site yet')
  })

  it('says no provider is chosen, not that a score is coming, when none is set', () => {
    expect(shieldLabel(score({ level: 2, unscored: true, noProvider: true }))).toBe('Website level 2 (Web?): no Web3 Score provider is chosen')
  })

  it('says the provider could not be reached, never that there is no score, when it was asked and did not answer', () => {
    expect(shieldLabel(score({ level: 2, unscored: true, unreachable: true }))).toBe('Website level 2 (Web?): the Web3 Score provider could not be reached, so Orivon will ask again')
  })

  it('says the provider is still being asked, not that there is no score, while the lookup goes on', () => {
    expect(shieldLabel(score({ level: 2, unscored: true, pending: true }))).toBe('Website level 2 (Web?): still checking with the Web3 Score provider')
  })

  it('keeps naming developer mode beside Web?', () => {
    expect(shieldLabel(score({ level: 2, unscored: true, localDev: true }))).toBe('Website level 2 (Web?): no Web3 Score for this site yet (developer mode)')
  })

  it('names a developer override, so it is never read as observed', () => {
    expect(shieldLabel(score({ level: 4, overridden: true }))).toBe('Website level 4 (Web3) (developer override)')
  })

  it('names developer mode when the level rests on a local DDOC', () => {
    expect(shieldLabel(score({ level: 2, localDev: true, judgedBy: 'Test provider' }))).toBe('Website level 2 (Web2.5), judged by Test provider (developer mode)')
    expect(shieldLabel(score({ level: 3, localDev: true }))).toBe('Website level 3 (Web2.5) (developer mode)')
  })

  it('names the provider whose judgement the level is, and developer mode beside it', () => {
    expect(shieldLabel(score({ level: 3, judgedBy: 'Test provider' }))).toBe('Website level 3 (Web2.5), judged by Test provider')
    expect(shieldLabel(score({ level: 3, judgedBy: 'Test provider', localDev: true }))).toBe('Website level 3 (Web2.5), judged by Test provider (developer mode)')
  })

  it('names each provider that judged another level, after the one that judged, and before developer mode', () => {
    const disagreeing = [{ by: 'Kann', level: 2 }, { by: 'Mira', level: 1 }]
    expect(shieldLabel(score({ level: 4, judgedBy: 'Attila', disagreeing }))).toBe('Website level 4 (Web3), judged by Attila; Kann says L2, Mira says L1')
    expect(shieldLabel(score({ level: 3, judgedBy: 'Attila', disagreeing: [{ by: 'Kann', level: 4 }], localDev: true }))).toBe('Website level 3 (Web2.5), judged by Attila; Kann says L4 (developer mode)')
  })

  it('adds each warning, named by the provider that gave it, last of all', () => {
    const warnings = [{ by: 'Attila', kind: 'phishing' as const }]
    expect(shieldLabel(score({ level: 4, judgedBy: 'Attila', warnings }))).toBe('Website level 4 (Web3), judged by Attila · Warning: phishing (Attila)')
    expect(shieldLabel(score({ level: 4, judgedBy: 'Attila', disagreeing: [{ by: 'Kann', level: 2 }], localDev: true, warnings: [...warnings, { by: 'Kann', kind: 'drainer' }] })))
      .toBe('Website level 4 (Web3), judged by Attila; Kann says L2 (developer mode) · Warning: phishing (Attila), wallet drainer (Kann)')
    expect(shieldLabel(score({ level: 2, unscored: true, noProvider: false, warnings }))).toBe('Website level 2 (Web?): no Web3 Score for this site yet · Warning: phishing (Attila)')
  })

  it('keeps a warning beside a developer override, which only changes the level', () => {
    expect(shieldLabel(score({ level: 4, overridden: true, warnings: [{ by: 'Attila', kind: 'malware' }] }))).toBe('Website level 4 (Web3) (developer override) · Warning: malware (Attila)')
  })

  it('says nothing of other providers when none disagrees, and names them without "judged by" for a level no provider judged', () => {
    expect(shieldLabel(score({ level: 4, judgedBy: 'Attila' }))).toBe('Website level 4 (Web3), judged by Attila')
    expect(shieldLabel(score({ level: 2, disagreeing: [{ by: 'Kann', level: 4 }] }))).toBe('Website level 2 (Web2.5); Kann says L4')
  })
})

describe('shieldLabel, for a verdict a provider draws in its own marks', () => {
  const look = { by: 'Attila', level: 4 as const, graded: { id: 'web3', label: 'Verified', tone: '#16a34a', ink: { light: '#14532d', dark: '#bbf7d0' }, icon: undefined, note: undefined }, added: { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined } }

  it('names the provider whose mark is drawn, the wording it gave the graded mark and the mark it added', () => {
    expect(shieldLabel(score({ level: 4, judgedBy: 'Attila', look }))).toBe('Website level 4 (Web3), judged by Attila (its mark: Verified), marked Audited')
  })

  it('does not say judged by of a level the provider did not give, and names the level it did', () => {
    expect(shieldLabel(score({ level: 2, look: { ...look, level: 1, graded: undefined } }))).toBe('Website level 2 (Web2.5), marked Audited by Attila (it says L1)')
  })

  it('leaves a graded mark restyled with its own word as it was', () => {
    expect(shieldLabel(score({ level: 4, judgedBy: 'Attila', look: { ...look, graded: { ...look.graded, label: 'Web3' }, added: undefined } }))).toBe('Website level 4 (Web3), judged by Attila')
  })

  it('does not name a provider on a developer override', () => {
    expect(shieldLabel(score({ level: 4, overridden: true, look }))).toBe('Website level 4 (Web3) (developer override)')
  })
})
