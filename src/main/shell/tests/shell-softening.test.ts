import { describe, expect, it } from 'vitest'
import type { SiteTrust, Web3Score } from '../../browsing/site-trust.js'
import { createShellSoftening, shownScoreOf } from '../shell-softening.js'

const SITE = 'https://site.eth'

const SCORE: Web3Score = {
  level: 4, overridden: false, judgedBy: 'Attila', pending: false, delivery: 3, deliveryOverridden: false, localDev: false,
  unscored: false, noProvider: false, unreachable: false, unprotected: false, server: undefined
}

/** The slice of a trust `web3Score` reads, for a page a provider judged (or did not). */
function trust (shown: { level: number, judged: boolean, status?: string, pending?: boolean }): SiteTrust {
  return {
    levelOverride: undefined,
    displayedLevel: shown.level,
    displayedDelivery: 3,
    deliveryOverride: undefined,
    judgedShown: shown.judged,
    judged: shown.judged ? { status: 'judged', provider: { name: 'Attila', address: 'ipfs://attila.eth/score' } } : { status: shown.status ?? 'no-score' },
    homePending: shown.pending ?? false,
    ddoc: { status: 'verified' }
  } as unknown as SiteTrust
}

describe('shownScoreOf', () => {
  it('reads a level a provider judged as judged', () => {
    expect(shownScoreOf(SCORE)).toEqual({ judged: true, level: 4, anyWarning: false })
  })

  it('reads no score as none', () => {
    expect(shownScoreOf(null)).toBeUndefined()
  })

  it('does not read as judged a level the browser observed, a developer override, a lookup under way or one that failed', () => {
    for (const score of [
      { ...SCORE, judgedBy: undefined, unscored: true },
      { ...SCORE, overridden: true },
      { ...SCORE, pending: true },
      { ...SCORE, unreachable: true }
    ]) expect(shownScoreOf(score)?.judged, JSON.stringify(score)).toBe(false)
  })
})

describe('createShellSoftening', () => {
  function softening (answer: SiteTrust | null | undefined, enabled = true): ReturnType<typeof createShellSoftening> {
    return createShellSoftening({ siteTrustFor: () => answer === undefined ? undefined : Promise.resolve(answer), enabled: () => enabled, waitMs: 20 })
  }

  it('softens a page the first provider judged Level 4', async () => {
    expect(await softening(trust({ level: 4, judged: true }))(SITE)).toBe(4)
  })

  it('does not soften with the setting off', async () => {
    expect(await softening(trust({ level: 4, judged: true }), false)(SITE)).toBeUndefined()
  })

  it('does not soften a Level 4 the provider did not judge, or a judged level below 4', async () => {
    expect(await softening(trust({ level: 4, judged: false }))(SITE)).toBeUndefined()
    expect(await softening(trust({ level: 3, judged: true }))(SITE)).toBeUndefined()
  })

  it('does not soften while the provider is still being asked, when it did not answer, or when no window can say', async () => {
    expect(await softening(trust({ level: 2, judged: false, status: 'pending', pending: true }))(SITE)).toBeUndefined()
    expect(await softening(trust({ level: 2, judged: false, status: 'unreachable' }))(SITE)).toBeUndefined()
    expect(await softening(null)(SITE)).toBeUndefined()
    expect(await softening(undefined)(SITE)).toBeUndefined()
  })
})
