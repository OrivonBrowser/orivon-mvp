import { describe, expect, it } from 'vitest'
import { createScoreSoftening, softeningFromContext, softeningLevelOf, softeningLookupFromContext } from '../score-softening.js'
import type { ShownScore, SofteningSources } from '../score-softening.js'

const SITE = 'https://site.eth'
const FIRST_L4: ShownScore = { judged: true, level: 4, anyWarning: false, badge: { level: 4, by: 'Attila' } }

/** The level alone, as a surface that only draws rows asks it. */
const levelOf = (given: SofteningSources) => softeningLevelOf(createScoreSoftening(given))

function sources (overrides: Partial<SofteningSources> = {}): SofteningSources {
  return { developerOverride: () => undefined, enabled: () => true, shownScore: async () => FIRST_L4, waitMs: 20, ...overrides }
}

describe('createScoreSoftening', () => {
  it('softens for a site the first provider rates Level 4 and nobody warns about, with the setting on', async () => {
    expect(await levelOf(sources())(SITE)).toBe(4)
  })

  it('does not soften with the setting off', async () => {
    expect(await levelOf(sources({ enabled: () => false }))(SITE)).toBeUndefined()
  })

  it('does not soften a level the browser observed, or a judged level below 4', async () => {
    expect(await levelOf(sources({ shownScore: async () => ({ ...FIRST_L4, judged: false }) }))(SITE)).toBeUndefined()
    for (const level of [1, 2, 3] as const) {
      expect(await levelOf(sources({ shownScore: async () => ({ ...FIRST_L4, level }) }))(SITE), String(level)).toBeUndefined()
    }
  })

  it('does not soften when a provider warns about the site', async () => {
    expect(await levelOf(sources({ shownScore: async () => ({ ...FIRST_L4, anyWarning: true }) }))(SITE)).toBeUndefined()
  })

  it('does not soften while the score is unknown: no answer, a failed lookup, or one still under way', async () => {
    expect(await levelOf(sources({ shownScore: async () => undefined }))(SITE)).toBeUndefined()
    expect(await levelOf(sources({ shownScore: async () => { throw new Error('offline') } }))(SITE)).toBeUndefined()
    expect(await levelOf(sources({ shownScore: async () => await new Promise<ShownScore>(() => {}) }))(SITE)).toBeUndefined()
  })

  it('does not ask the score at all when the setting is off', async () => {
    let asked = 0
    const softening = levelOf(sources({ enabled: () => false, shownScore: async () => { asked += 1; return FIRST_L4 } }))
    await softening(SITE)
    expect(asked).toBe(0)
  })

  it('lets a developer override stand, whatever the setting and the score say, and without asking the score', async () => {
    let asked = 0
    const softening = levelOf(sources({
      developerOverride: (origin) => origin === SITE ? 4 : undefined,
      enabled: () => false,
      shownScore: async () => { asked += 1; return { ...FIRST_L4, level: 1, anyWarning: true } }
    }))
    expect(await softening(SITE)).toBe(4)
    expect(await softening('https://other.eth')).toBeUndefined()
    expect(asked).toBe(0)
  })

  it('keeps a provider\'s warning under a developer override and softens nothing then', async () => {
    const warned: ShownScore = { ...FIRST_L4, anyWarning: true, warnings: [{ by: 'Kann', kind: 'phishing' }] }
    const lookup = createScoreSoftening(sources({ developerOverride: () => 4, shownScore: async () => warned }))
    expect(await lookup(SITE, true)).toEqual({ level: undefined, badge: { level: 4 }, warnings: [{ by: 'Kann', kind: 'phishing' }] })
    expect(await createScoreSoftening(sources({ developerOverride: () => 4 }))(SITE, true)).toEqual({ level: 4, badge: { level: 4 } })
  })

  it('passes an override below 4 through, as the surfaces read only Level 4', async () => {
    expect(await levelOf(sources({ developerOverride: () => 2, enabled: () => false }))(SITE)).toBe(2)
  })

  it('reads the setting at the moment of the ask, so a change applies at once', async () => {
    let on = true
    const softening = levelOf(sources({ enabled: () => on }))
    expect(await softening(SITE)).toBe(4)
    on = false
    expect(await softening(SITE)).toBeUndefined()
  })
})

describe('what a site connection may rest on', () => {
  it('unlocks for a judged Level 4 nobody warns about, whatever the softening setting says', async () => {
    expect((await createScoreSoftening(sources())(SITE)).unlock).toBe(true)
    expect((await createScoreSoftening(sources({ enabled: () => false }))(SITE, true)).unlock).toBe(true)
  })

  it('does not unlock for a warning, a level the browser observed, or a judged level below 4', async () => {
    expect((await createScoreSoftening(sources({ shownScore: async () => ({ ...FIRST_L4, anyWarning: true }) }))(SITE)).unlock).toBe(false)
    expect((await createScoreSoftening(sources({ shownScore: async () => ({ ...FIRST_L4, judged: false }) }))(SITE)).unlock).toBe(false)
    expect((await createScoreSoftening(sources({ shownScore: async () => ({ ...FIRST_L4, level: 3 }) }))(SITE)).unlock).toBe(false)
  })

  it('says nothing while the score is pending, unreachable or a developer override', async () => {
    expect((await createScoreSoftening(sources({ shownScore: async () => undefined }))(SITE)).unlock).toBeUndefined()
    expect((await createScoreSoftening(sources({ shownScore: async () => await new Promise<ShownScore>(() => {}) }))(SITE)).unlock).toBeUndefined()
    expect((await createScoreSoftening(sources({ developerOverride: () => 4 }))(SITE)).unlock).toBeUndefined()
  })

  it('carries the setting that lets a Level 4 site connect, read at each ask', async () => {
    let on = false
    const lookup = createScoreSoftening(sources({ connectAtLevel4: () => on }))
    expect((await lookup(SITE)).autoConnect).toBe(false)
    on = true
    expect((await lookup(SITE)).autoConnect).toBe(true)
    expect((await createScoreSoftening(sources())(SITE)).autoConnect).toBe(false)
  })
})

describe('softeningFromContext', () => {
  it('answers the developer override alone until the shell has published the softening', async () => {
    const softening = softeningFromContext({ scoreSofteningFor: undefined }, (origin) => origin === SITE ? 4 : undefined)
    expect(await softening(SITE)).toBe(4)
    expect(await softening('https://other.eth')).toBeUndefined()
  })

  it('reads the published softening at the moment of each ask', async () => {
    const ctx: { scoreSofteningFor: ((origin: string) => Promise<{ level: 4 | undefined, badge: undefined }>) | undefined } = { scoreSofteningFor: undefined }
    const softening = softeningFromContext(ctx, () => undefined)
    expect(await softening(SITE)).toBeUndefined()
    ctx.scoreSofteningFor = async () => ({ level: 4, badge: undefined })
    expect(await softening(SITE)).toBe(4)
  })
})

describe('the badge of the same read', () => {
  it('is the shield\'s badge beside the level, one read for both', async () => {
    let asked = 0
    const lookup = createScoreSoftening(sources({ shownScore: async () => { asked += 1; return FIRST_L4 } }))
    expect(await lookup(SITE, true)).toEqual({ level: 4, badge: { level: 4, by: 'Attila' }, unlock: true, autoConnect: false })
    expect(asked).toBe(1)
  })

  it('carries what the providers warn of beside the badge, with softening on or off, and never softens', async () => {
    const warned: ShownScore = { ...FIRST_L4, anyWarning: true, warnings: [{ by: 'Kann', kind: 'phishing' }] }
    const expected = { level: undefined, badge: { level: 4, by: 'Attila' }, unlock: false, autoConnect: false, warnings: [{ by: 'Kann', kind: 'phishing' }] }
    expect(await createScoreSoftening(sources({ shownScore: async () => warned }))(SITE, true)).toEqual(expected)
    expect(await createScoreSoftening(sources({ enabled: () => false, shownScore: async () => warned }))(SITE, true)).toEqual(expected)
  })

  it('carries no warnings when none was given', async () => {
    expect(await createScoreSoftening(sources({ shownScore: async () => ({ ...FIRST_L4, warnings: [] }) }))(SITE, true)).toEqual({ level: 4, badge: { level: 4, by: 'Attila' }, unlock: true, autoConnect: false })
  })

  it('reads the shield for a caller that draws the badge even with softening off, and still never softens', async () => {
    expect(await createScoreSoftening(sources({ enabled: () => false }))(SITE, true)).toEqual({ level: undefined, badge: { level: 4, by: 'Attila' }, unlock: true, autoConnect: false })
  })

  it('leaves the shield alone with softening off for a caller that does not draw the badge', async () => {
    expect(await createScoreSoftening(sources({ enabled: () => false, shownScore: async () => { throw new Error('read') } }))(SITE)).toEqual({ level: undefined, badge: undefined })
  })

  it('is none while the score is unknown, so a slow or failed lookup never reads as Not rated', async () => {
    expect((await createScoreSoftening(sources({ shownScore: async () => undefined }))(SITE, true)).badge).toBeUndefined()
    expect((await createScoreSoftening(sources({ shownScore: async () => await new Promise<ShownScore>(() => {}) }))(SITE, true)).badge).toBeUndefined()
    expect(await createScoreSoftening(sources({ shownScore: async () => ({ ...FIRST_L4, judged: false, badge: { level: null } }) }))(SITE, true)).toEqual({ level: undefined, badge: { level: null }, unlock: false, autoConnect: false })
  })

  it('gives a developer override its level and no provider', async () => {
    expect(await createScoreSoftening(sources({ developerOverride: () => 2 }))(SITE, true)).toEqual({ level: 2, badge: { level: 2 } })
    expect(await softeningLookupFromContext({ scoreSofteningFor: undefined }, () => 3)(SITE, true)).toEqual({ level: 3, badge: { level: 3 } })
    expect(await softeningLookupFromContext({ scoreSofteningFor: undefined }, () => undefined)(SITE, true)).toEqual({ level: undefined, badge: undefined })
  })
})

describe('the tab that asked', () => {
  it('reaches the shield read, for the badge and for the softening alike, and is left out when no surface knows it', async () => {
    const seen: Array<number | undefined> = []
    const lookup = createScoreSoftening(sources({ shownScore: async (_origin, asking) => { seen.push(asking); return FIRST_L4 } }))
    await lookup(SITE, true, 41)
    await lookup(SITE, false, 42)
    await lookup(SITE, true)
    expect(seen).toEqual([41, 42, undefined])
  })

  it('reaches the shield read beside a developer override, whose badge still reads the shield for the warnings', async () => {
    const seen: Array<number | undefined> = []
    const lookup = createScoreSoftening(sources({ developerOverride: () => 2, shownScore: async (_origin, asking) => { seen.push(asking); return FIRST_L4 } }))
    await lookup(SITE, true, 43)
    expect(seen).toEqual([43])
  })

  it('is passed on by the lookup a surface builds from the shell\'s, and left out of the developer override\'s own answer', async () => {
    const seen: Array<number | undefined> = []
    const published = createScoreSoftening(sources({ shownScore: async (_origin, asking) => { seen.push(asking); return FIRST_L4 } }))
    await softeningLookupFromContext({ scoreSofteningFor: published }, () => undefined)(SITE, true, 44)
    expect(seen).toEqual([44])
    expect(await softeningLookupFromContext({ scoreSofteningFor: undefined }, () => 3)(SITE, true, 44)).toEqual({ level: 3, badge: { level: 3 } })
  })
})

describe('a prompt drawn while the pre-install is adding a score provider', () => {
  /** The shield as the providers the registry holds now judge `SITE`: unscored until the provider joins. */
  function shieldOf (state: { joined: boolean }): SofteningSources['shownScore'] {
    return async () => state.joined ? FIRST_L4 : { ...FIRST_L4, judged: false, badge: undefined }
  }

  it('waits for the provider outside the shield\'s own wait, so a site the provider rates Level 4 is softened and unlocked from the first prompt', async () => {
    const state = { joined: false }
    const lookup = createScoreSoftening(sources({
      shownScore: shieldOf(state),
      joined: async () => { await new Promise((resolve) => setTimeout(resolve, 80)); state.joined = true }
    }))
    const answer = await lookup(SITE, true)
    expect(answer.level).toBe(4)
    expect(answer.unlock).toBe(true)
    expect(answer.badge).toEqual({ level: 4, by: 'Attila' })
  })

  it('leaves the site asked when the provider did not join by the time the wait ends', async () => {
    const state = { joined: false }
    const lookup = createScoreSoftening(sources({ shownScore: shieldOf(state), joined: async () => {} }))
    const answer = await lookup(SITE, true)
    expect(answer.level).toBeUndefined()
    expect(answer.unlock).toBe(false)
  })

  it('reads the person\'s setting again after the wait, so a prompt is not softened once the person turned it off meanwhile', async () => {
    const state = { joined: false, enabled: true }
    const lookup = createScoreSoftening(sources({
      enabled: () => state.enabled,
      shownScore: shieldOf(state),
      joined: async () => { state.joined = true; state.enabled = false }
    }))
    const answer = await lookup(SITE)
    expect(answer.level).toBeUndefined()
    expect(answer.unlock).toBeFalsy()
  })

  it('does not wait for the provider when the answer is not drawn from the shield', async () => {
    let waited = 0
    const lookup = createScoreSoftening(sources({ enabled: () => false, joined: async () => { waited += 1 } }))
    await lookup(SITE)
    expect(waited).toBe(0)
  })

  it('waits for it before the shield is read for the badge beside a developer override', async () => {
    const state = { joined: false }
    const lookup = createScoreSoftening(sources({
      developerOverride: () => 2,
      shownScore: async () => state.joined ? { ...FIRST_L4, anyWarning: true, warnings: [{ by: 'Attila', kind: 'phishing' }] } : FIRST_L4,
      joined: async () => { await new Promise((resolve) => setTimeout(resolve, 80)); state.joined = true }
    }))
    expect((await lookup(SITE, true)).warnings).toEqual([{ by: 'Attila', kind: 'phishing' }])
  })
})
