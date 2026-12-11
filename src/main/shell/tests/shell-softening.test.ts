import { describe, expect, it, vi } from 'vitest'
import type { SiteTrust, Web3Score } from '../../browsing/site-trust.js'
import { NO_MIX } from '../../../trust/score-mix.js'
import type { Mix } from '../../../trust/score-mix.js'
import { badgeOf, createShellSoftening, questionTabOn, shownScoreOf, strictestTab, strictestTabOn } from '../shell-softening.js'
import type { QuestionTab } from '../shell-softening.js'

const SITE = 'https://site.eth'
const TAB = 31

const SCORE: Web3Score = {
  level: 4, overridden: false, judgedBy: 'Attila', disagreeing: [], warnings: [], pending: false, asking: false, delivery: 3, deliveryOverridden: false, localDev: false,
  unscored: false, noProvider: false, unreachable: false, markPending: false, unprotected: false, server: undefined
}

/** The first provider in the order judged Level 4, and none warns. */
const UNLOCKS: Mix = { ...NO_MIX, shown: { level: 4, by: 'Attila' }, unlock: true }

/** The slice of a trust `web3Score` reads, for a page a provider judged (or did not). `mix` defaults to the first provider having judged it. */
function trust (shown: { level: number, judged: boolean, status?: string, pending?: boolean, mix?: Mix }): SiteTrust {
  return {
    levelOverride: undefined,
    displayedLevel: shown.level,
    displayedDelivery: 3,
    deliveryOverride: undefined,
    judgedShown: shown.judged,
    judged: shown.judged ? { status: 'judged', provider: { name: 'Attila', address: 'ipfs://attila.eth/score' } } : { status: shown.status ?? 'no-score' },
    homePending: shown.pending ?? false,
    mix: shown.mix ?? { ...NO_MIX, unlock: shown.judged && shown.level === 4 },
    ddoc: { status: 'verified' }
  } as unknown as SiteTrust
}

describe('shownScoreOf', () => {
  it('reads a level a provider judged as judged', () => {
    expect(shownScoreOf(SCORE, UNLOCKS)).toEqual({ judged: true, level: 4, anyWarning: false, warnings: [], badge: { level: 4, by: 'Attila' } })
  })

  it('does not read as judged a level a later provider gave while the first one could not be reached, though the shield names that provider', () => {
    expect(shownScoreOf(SCORE, { ...UNLOCKS, unlock: false, shown: { level: 4, by: 'Kann' } })).toMatchObject({ judged: false, level: 4, badge: { level: 4, by: 'Attila' } })
  })

  it('carries a warning from any provider', () => {
    expect(shownScoreOf(SCORE, { ...UNLOCKS, warnings: [{ by: 'Kann', kind: 'phishing' }] })?.anyWarning).toBe(true)
  })

  it('carries each warning, named by its provider, for a prompt to draw', () => {
    const warnings = [{ by: 'Kann', kind: 'phishing' as const }, { by: 'Mira', kind: 'drainer' as const }]
    expect(shownScoreOf(SCORE, { ...UNLOCKS, unlock: false, warnings })?.warnings).toEqual(warnings)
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
    ]) expect(shownScoreOf(score, UNLOCKS)?.judged, JSON.stringify(score)).toBe(false)
  })
})

const GRADED = { id: 'web3', label: 'Web3', tone: '#16a34a', ink: { light: '#14532d', dark: '#bbf7d0' }, icon: undefined, note: undefined }
const ADDED = { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined }
const LOOK = { by: 'Attila', level: 4 as const, graded: GRADED, added: ADDED }

describe('badgeOf', () => {
  it('carries the look of the provider that judged the level', () => {
    expect(badgeOf({ ...SCORE, look: LOOK })).toEqual({ level: 4, by: 'Attila', look: LOOK })
  })

  it('names the provider whose look is drawn only where the level shown is the one it gave', () => {
    expect(badgeOf({ ...SCORE, judgedBy: undefined, look: LOOK })).toEqual({ level: 4, by: 'Attila', look: LOOK })
    expect(badgeOf({ ...SCORE, judgedBy: undefined, level: 2, look: LOOK })).toEqual({ level: 2, look: LOOK })
  })

  it('gives a developer override no look', () => {
    expect(badgeOf({ ...SCORE, overridden: true, judgedBy: undefined, level: 2, look: LOOK })).toEqual({ level: 2 })
  })

  it('names the level and the provider that judged it', () => {
    expect(badgeOf(SCORE)).toEqual({ level: 4, by: 'Attila' })
  })

  it('gives a developer override its level and no provider', () => {
    expect(badgeOf({ ...SCORE, overridden: true, judgedBy: undefined, level: 2 })).toEqual({ level: 2 })
  })

  it('says Not rated once a provider answered with nothing or could not assess the page', () => {
    expect(badgeOf({ ...SCORE, judgedBy: undefined, unscored: true, level: 2 })).toEqual({ level: null })
  })

  it('draws the level the shield shows when nothing was judged and the score is not the unscored case', () => {
    expect(badgeOf({ ...SCORE, judgedBy: undefined, unscored: false, level: 1 })).toEqual({ level: 1 })
    expect(badgeOf({ ...SCORE, judgedBy: undefined, unscored: false, level: 2 })).toEqual({ level: 2 })
  })

  it('draws no badge while the provider is still being asked, when it did not answer, or when none is chosen', () => {
    for (const score of [{ ...SCORE, judgedBy: undefined, pending: true }, { ...SCORE, judgedBy: undefined, unreachable: true }, { ...SCORE, judgedBy: undefined, noProvider: true }]) expect(badgeOf(score), JSON.stringify(score)).toBeUndefined()
  })
})

describe('createShellSoftening', () => {
  function softening (answer: SiteTrust | null | undefined, enabled = true): ReturnType<typeof createShellSoftening> {
    return createShellSoftening({ tabOn: () => ({ id: TAB }), siteTrustFor: () => answer === undefined ? undefined : Promise.resolve(answer), enabled: () => enabled, waitMs: 20 })
  }

  it('reads the shield for the tab that shows the site, whose document decides, and for no tab when none shows it', async () => {
    const read = vi.fn((_origin: string, _tab: number) => Promise.resolve(trust({ level: 4, judged: true })))
    const shown = createShellSoftening({ tabOn: (origin) => origin === SITE ? { id: TAB } : undefined, siteTrustFor: read, enabled: () => true, waitMs: 20 })
    expect((await shown(SITE)).level).toBe(4)
    expect(read).toHaveBeenCalledWith(SITE, TAB)
    expect((await shown('https://closed.eth')).level, 'a site no tab shows').toBeUndefined()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('reads the shield for the tab that asked, though no tab shows the site yet, and draws its badge; with no tab known it draws none, as before', async () => {
    const read = vi.fn((_origin: string, _tab: number) => Promise.resolve(trust({ level: 2, judged: false })))
    const asked = (origin: string, asking?: number): QuestionTab | undefined => asking === undefined ? undefined : { id: asking, badgeOnly: true }
    const shown = createShellSoftening({ tabOn: asked, siteTrustFor: read, enabled: () => true, waitMs: 20 })
    expect((await shown(SITE, true, TAB)).badge, 'the asking tab is read').toEqual({ level: null })
    expect(read).toHaveBeenCalledWith(SITE, TAB)
    expect((await shown(SITE, true)).badge, 'no tab shows the site and none asked').toBeUndefined()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('draws the badge of the asking tab that does not show the site yet, and softens and unlocks nothing for it, though the mount reads Level 4 judged with softening on', async () => {
    const read = vi.fn((_origin: string, _tab: number) => Promise.resolve(trust({ level: 4, judged: true })))
    const asked = (origin: string, asking?: number): QuestionTab | undefined => asking === undefined ? undefined : { id: asking, badgeOnly: true }
    const answer = await createShellSoftening({ tabOn: asked, siteTrustFor: read, enabled: () => true, connectAtLevel4: () => true, waitMs: 20 })(SITE, true, TAB)
    expect(answer.badge, 'the badge is the bar\'s').toEqual({ level: 4, by: 'Attila' })
    expect(answer.level, 'no row is softened for a document that is not shown yet').toBeUndefined()
    expect(answer.unlock, 'no connection rests on it').toBe(false)
    // A tab that shows the site decides the same read in full.
    const showing = await createShellSoftening({ tabOn: () => ({ id: TAB }), siteTrustFor: read, enabled: () => true, waitMs: 20 })(SITE, true, TAB)
    expect(showing.level).toBe(4)
    expect(showing.unlock).toBe(true)
  })

  it('does not soften a page whose tab shows a document an unprotected mount served, though the mount the site holds now is checked and judged Level 4', async () => {
    const checked = trust({ level: 4, judged: true })
    const unprotected = trust({ level: 1, judged: false })
    const shield = createShellSoftening({ tabOn: () => ({ id: TAB }), siteTrustFor: (_origin, tab) => Promise.resolve(tab === TAB ? unprotected : checked), enabled: () => true, waitMs: 20 })
    expect((await shield(SITE)).level).toBeUndefined()
  })

  it('softens a page the first provider judged Level 4', async () => {
    expect((await softening(trust({ level: 4, judged: true }))(SITE)).level).toBe(4)
  })

  it('does not soften with the setting off', async () => {
    expect((await softening(trust({ level: 4, judged: true }), false)(SITE)).level).toBeUndefined()
  })

  it('does not soften a Level 4 the provider did not judge, or a judged level below 4', async () => {
    expect((await softening(trust({ level: 4, judged: false }))(SITE)).level).toBeUndefined()
    expect((await softening(trust({ level: 3, judged: true }))(SITE)).level).toBeUndefined()
  })

  it('does not soften a Level 4 shown from a later provider, since only the first one in the order may unlock', async () => {
    expect((await softening(trust({ level: 4, judged: true, mix: { ...NO_MIX, shown: { level: 4, by: 'Kann' }, unlock: false } }))(SITE)).level).toBeUndefined()
  })

  it('does not soften while the provider is still being asked, when it did not answer, or when no window can say', async () => {
    expect((await softening(trust({ level: 2, judged: false, status: 'pending', pending: true }))(SITE)).level).toBeUndefined()
    expect((await softening(trust({ level: 2, judged: false, status: 'unreachable' }))(SITE)).level).toBeUndefined()
    expect((await softening(null)(SITE)).level).toBeUndefined()
    expect((await softening(undefined)(SITE)).level).toBeUndefined()
  })

  it('hands the badge of the same read beside the level, and the badge does not wait for the setting', async () => {
    expect(await softening(trust({ level: 4, judged: true }))(SITE, true)).toEqual({ level: 4, badge: { level: 4, by: 'Attila' }, unlock: true, autoConnect: false })
    expect(await softening(trust({ level: 4, judged: true }), false)(SITE, true)).toEqual({ level: undefined, badge: { level: 4, by: 'Attila' }, unlock: true, autoConnect: false })
    expect(await softening(trust({ level: 2, judged: false }))(SITE, true)).toEqual({ level: undefined, badge: { level: null }, unlock: false, autoConnect: false })
  })

  it('leaves the badge out when no window can say, and while the provider is being asked', async () => {
    expect((await softening(undefined)(SITE, true)).badge).toBeUndefined()
    expect((await softening(trust({ level: 2, judged: false, status: 'pending', pending: true }))(SITE, true)).badge).toBeUndefined()
  })
})

describe('strictestTab', () => {
  it('picks a tab whose document a plain HTTP server served, even one in another session than the first tab', () => {
    const tabs = [{ id: 1, session: 'private' }, { id: 2, session: 'main' }]
    expect(strictestTab(tabs, (tab) => tab.session === 'main')?.id).toBe(2)
  })

  it('picks the first tab when none is unprotected, and none when there is no tab', () => {
    expect(strictestTab([{ id: 1 }, { id: 2 }], () => false)?.id).toBe(1)
    expect(strictestTab([], () => true)).toBeUndefined()
  })
})

describe('strictestTabOn', () => {
  const loads = (https: number[], http: number[] = []) => ({
    uncheckedHttpIn: (tab: { id: number }) => http.includes(tab.id),
    uncheckedHttpsIn: (tab: { id: number }) => https.includes(tab.id)
  })

  it('picks a tab whose own record is unchecked HTTPS over a checked tab listed first, so the question is not softened', () => {
    expect(strictestTabOn([{ id: 1 }, { id: 2 }], SITE, loads([2]))?.id).toBe(2)
  })

  it('picks a plain HTTP tab the same way, and the first tab when none is unchecked', () => {
    expect(strictestTabOn([{ id: 1 }, { id: 2 }], SITE, loads([], [2]))?.id).toBe(2)
    expect(strictestTabOn([{ id: 1 }, { id: 2 }], SITE, loads([]))?.id).toBe(1)
  })
})

describe('questionTabOn', () => {
  const loads = (https: number[], http: number[] = []) => ({
    uncheckedHttpIn: (tab: { id: number }) => http.includes(tab.id),
    uncheckedHttpsIn: (tab: { id: number }) => https.includes(tab.id)
  })

  it('is the tab that asked, read for its badge alone, when no tab shows the site yet, so a question drawn before the page commits draws its badge and softens nothing', () => {
    expect(questionTabOn([], SITE, loads([]), 9)).toEqual({ id: 9, badgeOnly: true })
  })

  it('is the tab that asked, deciding in full, when it is among the tabs that show the site and none of them is unchecked, whichever is listed first', () => {
    expect(questionTabOn([{ id: 1 }, { id: 2 }], SITE, loads([]), 2)).toEqual({ id: 2 })
  })

  it('is the first tab that shows the site, not the tab that asked, when the asker is not one of them: the asker\'s document has not committed and the tabs\' marks stand', () => {
    expect(questionTabOn([{ id: 1 }], SITE, loads([]), 9)).toEqual({ id: 1 })
    expect(questionTabOn([{ id: 1 }, { id: 2 }], SITE, loads([2]), 9)).toEqual({ id: 2 })
  })

  it('is still the tab that shows the site from a server nothing checked, so a question is softened only if no tab shows it from one', () => {
    expect(questionTabOn([{ id: 1 }, { id: 2 }], SITE, loads([2]), 1)).toEqual({ id: 2 })
    expect(questionTabOn([{ id: 1 }, { id: 2 }], SITE, loads([], [1]), 2)).toEqual({ id: 1 })
    expect(questionTabOn([{ id: 1 }], SITE, loads([1]), 9)).toEqual({ id: 1 })
  })

  it('is what the tabs alone give when the asker is not known: the strictest tab, the first, and none', () => {
    expect(questionTabOn([{ id: 1 }, { id: 2 }], SITE, loads([2]))).toEqual({ id: 2 })
    expect(questionTabOn([{ id: 1 }, { id: 2 }], SITE, loads([]))).toEqual({ id: 1 })
    expect(questionTabOn([], SITE, loads([]))).toBeUndefined()
  })
})
