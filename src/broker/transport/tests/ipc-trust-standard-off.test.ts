// trust.websiteScore and trust.mark while the person has Web3 Score's standard switched off, through a real broker: the switch is read by the
// same capability that reads it for `orivon.use`, a site that holds `trust.score` is told why it waits and any other site is denied as it always
// was, the lookup is never asked, and the grant stays so the score serves again with no question when the switch is on. The payload and the
// grant against a stub broker are ./ipc-trust.test.ts's.

import { describe, expect, it } from 'vitest'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { createBroker } from '../../index.js'
import { STANDARD_OFF_WORDS } from '../../capabilities/use.js'
import { APP, baseDeps, manifestWith } from '../../tests/index.test-helpers.js'
import { OTHER, envelope, frameFor } from './ipc.test-helpers.js'
import { handleControlRequest } from '../ipc.js'

const SCORE = 'WEB3_SCORE_0_1'

/** A broker whose Web3 Score switch the test turns, with `trust.score` granted to APP and declared (never granted) by OTHER. */
async function world () {
  const off = new Set<string>()
  const refused: string[] = []
  const broker = createBroker(baseDeps({
    standards: createOfficialRegistry(),
    standardSwitch: { isOn: (moduleCode) => !off.has(moduleCode), refused: (moduleCode) => { refused.push(moduleCode) } }
  }))
  await broker.registerApp(APP, manifestWith({ trust: { score: true } }))
  await broker.registerApp(OTHER, manifestWith({ trust: { score: true } }))
  await broker.grant(APP, 'trust.score', [])
  const asked: string[] = []
  const ctx = {
    requestGrant: undefined,
    websiteScore: async (origin: string, address: string) => { asked.push(`score ${origin} ${address}`); return { provider: 'P', level: 3 as const } },
    websiteMark: async (origin: string, of: string) => { asked.push(`mark ${origin} ${of}`); return { graded: 'web25' as const, level: 3 as const, provider: 'P' } }
  }
  const ask = async (origin: string, method: string, payload: unknown) => await handleControlRequest(broker, frameFor(origin), envelope(method, payload), undefined, undefined, ctx)
  return { off, refused, broker, asked, ask }
}

describe('orivon.trust while Web3 Score is switched off', () => {
  it('serves a site that holds trust.score while the standard is on', async () => {
    const { ask, asked } = await world()
    expect(await ask(APP, 'trust.websiteScore', { address: 'scored.eth' })).toMatchObject({ ok: true, result: { provider: 'P', level: 3 } })
    expect(await ask(APP, 'trust.mark', { of: 'scored.eth' })).toMatchObject({ ok: true, result: { graded: 'web25' } })
    expect(asked).toEqual([`score ${APP} scored.eth`, `mark ${APP} scored.eth`])
  })

  it('refuses a holder of trust.score with `unavailable` and the words, asks no lookup, and tells the report the standard', async () => {
    const { ask, asked, off, refused } = await world()
    off.add(SCORE)
    expect(await ask(APP, 'trust.websiteScore', { address: 'scored.eth' })).toEqual({ id: 'req-1', ok: false, code: 'unavailable', message: STANDARD_OFF_WORDS })
    expect(await ask(APP, 'trust.mark', { of: 'scored.eth' })).toEqual({ id: 'req-1', ok: false, code: 'unavailable', message: STANDARD_OFF_WORDS })
    expect(asked).toEqual([])
    expect(refused).toEqual([SCORE, SCORE])
  })

  it('denies a site that never held trust.score as it always did, so only a holder is told of the switch', async () => {
    const { ask, asked, off, refused } = await world()
    const before = await ask(OTHER, 'trust.websiteScore', { address: 'scored.eth' })
    off.add(SCORE)
    expect(await ask(OTHER, 'trust.websiteScore', { address: 'scored.eth' })).toEqual(before)
    expect(await ask(OTHER, 'trust.mark', { of: 'scored.eth' })).toMatchObject({ ok: false, code: 'denied' })
    expect(before).toMatchObject({ ok: false, code: 'denied' })
    expect(asked).toEqual([])
    expect(refused).toEqual([])
  })

  it('keeps the grant, and serves again the moment the switch is on', async () => {
    const { ask, asked, off, broker } = await world()
    off.add(SCORE)
    expect(await ask(APP, 'trust.websiteScore', { address: 'scored.eth' })).toMatchObject({ ok: false, code: 'unavailable' })
    expect(() => { broker.trust.requireScoreGrant(APP) }).not.toThrow()
    off.delete(SCORE)
    expect(await ask(APP, 'trust.websiteScore', { address: 'scored.eth' })).toMatchObject({ ok: true })
    expect(asked).toEqual([`score ${APP} scored.eth`])
  })

  it('switches Web3 Score and no other standard', async () => {
    const { ask, off } = await world()
    off.add('NAMES_0_1')
    expect(await ask(APP, 'trust.websiteScore', { address: 'scored.eth' })).toMatchObject({ ok: true })
  })
})
