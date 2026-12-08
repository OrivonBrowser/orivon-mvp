import { describe, expect, it } from 'vitest'
import type { SiteTrust } from '../../browsing/site-trust.js'
import { web3Score } from '../../browsing/site-trust.js'
import { badgeOf } from '../../shell/shell-softening.js'
import { NO_MIX } from '../../../trust/score-mix.js'
import { siteScoreOf } from '../site-score.js'

const PROVIDER = { name: 'Fixture provider', address: 'http://provider.test/score' }
const GRADED = { id: 'web3', label: 'Web3', tone: '#16a34a', ink: { light: '#14532d', dark: '#bbf7d0' }, icon: undefined, note: undefined }
const LOOK = { by: PROVIDER.name, level: 4 as const, graded: GRADED, added: undefined }

interface Shown {
  readonly observed?: 1 | 2
  readonly displayed: 1 | 2 | 3 | 4
  readonly judged?: 'judged' | 'no-score' | 'pending' | 'unreachable' | 'off'
  readonly judgedShown?: boolean
  readonly override?: 1 | 2 | 3 | 4
  readonly look?: unknown
}

/** The slice of a trust the shield and the sheet read; the rest of a `SiteTrust` is nothing either reads. */
const trust = (shown: Shown): SiteTrust => ({
  levelOverride: shown.override,
  level: { level: shown.observed ?? 2 },
  displayedLevel: shown.displayed,
  displayedDelivery: 3,
  deliveryOverride: undefined,
  judgedShown: shown.judgedShown ?? false,
  judged: shown.judged === 'judged' ? { status: 'judged', provider: PROVIDER } : { status: shown.judged ?? 'no-score' },
  homePending: false,
  mix: NO_MIX,
  ddoc: { status: 'verified' },
  look: shown.look,
  markPending: false,
  sourceCap: undefined,
  cappedBySource: false,
  server: undefined
}) as unknown as SiteTrust

describe('siteScoreOf', () => {
  it('names the level the shield shows and the provider that gave it, though this browser observed Level 2', () => {
    expect(siteScoreOf(trust({ displayed: 4, judged: 'judged', judgedShown: true }))).toEqual({ level: 4, provider: PROVIDER.name })
  })

  it('carries the look of the provider that gave the level', () => {
    expect(siteScoreOf(trust({ displayed: 4, judged: 'judged', judgedShown: true, look: LOOK }))).toEqual({ level: 4, provider: PROVIDER.name, look: LOOK })
  })

  it('says not rated, with no provider, for a page nobody judged: the level the browser observed is not a rating', () => {
    expect(siteScoreOf(trust({ displayed: 2, judged: 'no-score' }))).toEqual({ level: null })
  })

  it('says not rated while a provider is still being asked, when it could not be reached and when none is chosen', () => {
    for (const judged of ['pending', 'unreachable', 'off'] as const) expect(siteScoreOf(trust({ displayed: 2, judged })), judged).toEqual({ level: null })
  })

  it('names no provider beside a level it did not give: a judged Level 4 held down to the level observed reads as that level alone', () => {
    expect(siteScoreOf(trust({ displayed: 2, judged: 'judged', judgedShown: false }))).toEqual({ level: 2 })
  })

  it('names a level only this browser observed (Level 1) with no provider, and a developer override with none either', () => {
    expect(siteScoreOf(trust({ observed: 1, displayed: 1, judged: 'no-score' }))).toEqual({ level: 1 })
    expect(siteScoreOf(trust({ displayed: 4, override: 4, judged: 'judged', judgedShown: true }))).toEqual({ level: 4 })
  })

  it('knows nothing of a page whose trust is not known', () => {
    expect(siteScoreOf(null)).toEqual({ level: null })
  })

  it('never names another level or provider than the address bar and the first-visit question do for the same trust', () => {
    for (const shown of [
      { displayed: 4, judged: 'judged', judgedShown: true, look: LOOK },
      { displayed: 2, judged: 'judged', judgedShown: false },
      { displayed: 2, judged: 'no-score' },
      { displayed: 2, judged: 'pending' },
      { displayed: 1, observed: 1, judged: 'no-score' },
      { displayed: 3, override: 3, judged: 'off' }
    ] as const satisfies readonly Shown[]) {
      const score = siteScoreOf(trust(shown))
      const bar = web3Score(trust(shown))
      const question = bar === null ? undefined : badgeOf(bar)
      expect({ level: score.level, provider: score.provider }, JSON.stringify(shown)).toEqual({ level: question?.level ?? null, provider: question?.by })
    }
  })
})
