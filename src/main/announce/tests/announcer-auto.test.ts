// What the sheet "Publish this site?" does for an AI agent the person put in Auto: it is not asked, the announce goes on after every other check, and nothing is
// kept of the answer, so Manual asks about the same folder. In every other mode, and for a site, the sheet is asked as ever.
import { describe, expect, it } from 'vitest'
import { AGENT, ASKING_MODES, modeFake } from '../../agent-floor/tests/mode-fake.test-helpers.js'
import { TITLE } from '../yes-sheet.js'
import { announces, callOf, CID, finding, setup, SITE } from './announcer-rig.test-helpers.js'

/** A rig whose agent keeps `CID`, answered for by a fake of the person's mode. */
function rig (mode: Parameters<typeof modeFake>[0]) {
  const s = setup()
  const fake = modeFake(mode)
  s.state.pins[AGENT] = [CID]
  s.state.answeredBy = fake.answeredBy
  return { ...s, fake }
}

describe('Publish this site? for an agent in Auto', () => {
  it('is not asked, announces after the check and the port, and puts the question to the mode once, under its word', async () => {
    const { announcer, asked, events, sent, fake } = rig('auto')
    expect(await announcer.provide(callOf(AGENT), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toHaveLength(0)
    expect(events).toEqual(['pins', 'check', 'open-port', 'node:provide'])
    expect(announces(sent)).toBe(1)
    expect(fake.asked).toEqual([{ caller: AGENT, question: 'ipfs-publish' }])
  })

  it('keeps nothing of the answer: the same folder asks once the agent is in Manual', async () => {
    const { announcer, asked, fake } = rig('auto')
    await announcer.provide(callOf(AGENT), CID)
    expect(announcer.yes.size).toBe(0)
    fake.mode = 'manual'
    await announcer.unprovide(callOf(AGENT), CID)
    expect(await announcer.provide(callOf(AGENT), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked.map((spec) => spec.title)).toEqual([TITLE])
  })

  it('does not count a sheet the person already said yes to, or one that is switched off, because none would have been drawn', async () => {
    const remembered = rig('manual')
    await remembered.announcer.provide(callOf(AGENT), CID)
    remembered.fake.mode = 'auto'
    remembered.fake.asked.length = 0
    await remembered.announcer.provide(callOf(AGENT), CID)
    expect(remembered.fake.asked).toEqual([])
    const off = rig('auto')
    off.state.askBefore = false
    await off.announcer.provide(callOf(AGENT), CID)
    expect(off.fake.asked).toEqual([])
  })

  it('does not take the check\'s place: a folder the check holds back is not announced, and the mode is not asked', async () => {
    const { announcer, asked, sent, fake, state } = rig('auto')
    state.verdict = { ok: false, answer: 'ask-agent', findings: [finding('secret')] }
    expect(await announcer.provide(callOf(AGENT), CID)).toEqual({ verdict: 'ask-agent', kinds: ['secret'] })
    expect(asked).toHaveLength(0)
    expect(announces(sent)).toBe(0)
    expect(fake.asked).toEqual([])
  })

  it('answers a name of a folder not announced yet the same way, since it goes through the same yes', async () => {
    const { announcer, asked, sent, fake } = rig('auto')
    await announcer.keyCreate(callOf(AGENT), 'site')
    expect(await announcer.namePublish(callOf(AGENT), 'site', CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toHaveLength(0)
    expect(announces(sent)).toBe(1)
    expect(fake.asked).toEqual([{ caller: AGENT, question: 'ipfs-publish' }])
  })
})

describe('Publish this site? where the mode does not answer it', () => {
  it.each(ASKING_MODES)('asks for an agent in %s, and Not now announces nothing', async (mode) => {
    const { announcer, asked, sent, state } = rig(mode)
    state.answer = { response: 0, clicked: true }
    expect(await announcer.provide(callOf(AGENT), CID)).toEqual({ verdict: 'declined' })
    expect(asked.map((spec) => spec.title)).toEqual([TITLE])
    expect(announces(sent)).toBe(0)
  })

  it('asks for a site, whichever mode the agent beside it is in, and keeps the yes it is given', async () => {
    const { announcer, asked, sent, fake } = rig('auto')
    expect(await announcer.provide(callOf(SITE), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked.map((spec) => spec.title)).toEqual([TITLE])
    expect(announces(sent)).toBe(1)
    expect(fake.asked).toEqual([{ caller: SITE, question: 'ipfs-publish' }])
    expect(announcer.yes.size).toBe(1)
  })

  it('asks as it always did when no way to be answered is given', async () => {
    const { announcer, asked, state } = rig('auto')
    state.answeredBy = undefined
    await announcer.provide(callOf(AGENT), CID)
    expect(asked).toHaveLength(1)
  })
})
