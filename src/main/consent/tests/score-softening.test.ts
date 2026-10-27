import { describe, expect, it } from 'vitest'
import { createScoreSoftening, softeningFromContext } from '../score-softening.js'
import type { ShownScore, SofteningSources } from '../score-softening.js'

const SITE = 'https://site.eth'
const FIRST_L4: ShownScore = { judged: true, level: 4, anyWarning: false }

function sources (overrides: Partial<SofteningSources> = {}): SofteningSources {
  return { developerOverride: () => undefined, enabled: () => true, shownScore: async () => FIRST_L4, waitMs: 20, ...overrides }
}

describe('createScoreSoftening', () => {
  it('softens for a site the first provider rates Level 4 and nobody warns about, with the setting on', async () => {
    expect(await createScoreSoftening(sources())(SITE)).toBe(4)
  })

  it('does not soften with the setting off', async () => {
    expect(await createScoreSoftening(sources({ enabled: () => false }))(SITE)).toBeUndefined()
  })

  it('does not soften a level the browser observed, or a judged level below 4', async () => {
    expect(await createScoreSoftening(sources({ shownScore: async () => ({ judged: false, level: 4, anyWarning: false }) }))(SITE)).toBeUndefined()
    for (const level of [1, 2, 3] as const) {
      expect(await createScoreSoftening(sources({ shownScore: async () => ({ judged: true, level, anyWarning: false }) }))(SITE), String(level)).toBeUndefined()
    }
  })

  it('does not soften when a provider warns about the site', async () => {
    expect(await createScoreSoftening(sources({ shownScore: async () => ({ ...FIRST_L4, anyWarning: true }) }))(SITE)).toBeUndefined()
  })

  it('does not soften while the score is unknown: no answer, a failed lookup, or one still under way', async () => {
    expect(await createScoreSoftening(sources({ shownScore: async () => undefined }))(SITE)).toBeUndefined()
    expect(await createScoreSoftening(sources({ shownScore: async () => { throw new Error('offline') } }))(SITE)).toBeUndefined()
    expect(await createScoreSoftening(sources({ shownScore: async () => await new Promise<ShownScore>(() => {}) }))(SITE)).toBeUndefined()
  })

  it('does not ask the score at all when the setting is off', async () => {
    let asked = 0
    const softening = createScoreSoftening(sources({ enabled: () => false, shownScore: async () => { asked += 1; return FIRST_L4 } }))
    await softening(SITE)
    expect(asked).toBe(0)
  })

  it('lets a developer override stand, whatever the setting and the score say, and without asking the score', async () => {
    let asked = 0
    const softening = createScoreSoftening(sources({
      developerOverride: (origin) => origin === SITE ? 4 : undefined,
      enabled: () => false,
      shownScore: async () => { asked += 1; return { judged: true, level: 1, anyWarning: true } }
    }))
    expect(await softening(SITE)).toBe(4)
    expect(await softening('https://other.eth')).toBeUndefined()
    expect(asked).toBe(0)
  })

  it('passes an override below 4 through, as the surfaces read only Level 4', async () => {
    expect(await createScoreSoftening(sources({ developerOverride: () => 2, enabled: () => false }))(SITE)).toBe(2)
  })

  it('reads the setting at the moment of the ask, so a change applies at once', async () => {
    let on = true
    const softening = createScoreSoftening(sources({ enabled: () => on }))
    expect(await softening(SITE)).toBe(4)
    on = false
    expect(await softening(SITE)).toBeUndefined()
  })
})

describe('softeningFromContext', () => {
  it('answers the developer override alone until the shell has published the softening', async () => {
    const softening = softeningFromContext({ scoreSofteningFor: undefined }, (origin) => origin === SITE ? 4 : undefined)
    expect(await softening(SITE)).toBe(4)
    expect(await softening('https://other.eth')).toBeUndefined()
  })

  it('reads the published softening at the moment of each ask', async () => {
    const ctx: { scoreSofteningFor: ((origin: string) => Promise<4 | undefined>) | undefined } = { scoreSofteningFor: undefined }
    const softening = softeningFromContext(ctx, () => undefined)
    expect(await softening(SITE)).toBeUndefined()
    ctx.scoreSofteningFor = async () => 4
    expect(await softening(SITE)).toBe(4)
  })
})
