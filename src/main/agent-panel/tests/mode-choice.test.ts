// What a choice of mode in the frame of an agent's panel does, in main: only the four names are modes, Auto's first question is asked once per agent and only a yes
// from the person turns it on, every other answer leaves the mode, and the frame offers the words of the browser with the loosest marked.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { AGENT_MODES, MODE_WORDS } from '../../agent-floor/modes.js'
import type { AgentMode, ModeOrigin } from '../../agent-floor/modes.js'
import type { ModeResult } from '../../agent-floor/mode-store.js'
import { createModeChoice, modesFrame } from '../mode-choice.js'

const AGENT = integrationPrincipal('https://agent.example', 'helper') ?? ''
const OTHER = integrationPrincipal('https://other.example', 'second') ?? ''

/** A store of modes in memory, with the calls the choice made to it. */
function setup (options: { accepted?: boolean, saves?: boolean } = {}) {
  const modes = new Map<string, AgentMode>()
  const accepted = new Set<string>(options.accepted === true ? [AGENT, OTHER] : [])
  const calls: string[] = []
  const choice = createModeChoice({
    modeOf: (principal) => modes.get(principal) ?? 'manual',
    setMode: (principal, mode, origin: ModeOrigin): ModeResult => {
      calls.push(`set ${mode} from ${origin}`)
      if (options.saves === false) return { ok: false, reason: 'not-saved' }
      modes.set(principal, mode)
      return { ok: true, mode }
    },
    autoAccepted: (principal) => accepted.has(principal),
    acceptAuto: (principal) => {
      calls.push('accept auto')
      if (options.saves === false) return { ok: false, reason: 'not-saved' }
      accepted.add(principal)
      return { ok: true, mode: modes.get(principal) ?? 'manual' }
    }
  })
  /** An asker that answers as the person does, and is counted. */
  const asker = (answer: boolean) => {
    const state = { asked: 0 }
    return { state, ask: async () => { state.asked += 1; return answer } }
  }
  return { choice, modes, accepted, calls, asker }
}

describe('a mode that is not one of the four', () => {
  it.each(['bypass', 'Auto', ' auto', '', 'constructor', 4, null, undefined, ['auto'], { mode: 'auto' }])('changes nothing and asks nothing: %j', async (mode) => {
    const { choice, modes, calls, asker } = setup()
    const { state, ask } = asker(true)
    expect(await choice.choose(AGENT, mode, ask)).toEqual({ ok: false, reason: 'unknown-mode' })
    expect(state.asked).toBe(0)
    expect(calls).toEqual([])
    expect(modes.size).toBe(0)
  })
})

describe('the modes that need no question', () => {
  it.each(['manual', 'edits', 'plan'] as const)('%s is set at once, as the frame\'s choice, and nothing is asked', async (mode) => {
    const { choice, modes, calls, asker } = setup()
    const { state, ask } = asker(true)
    expect(await choice.choose(AGENT, mode, ask)).toEqual({ ok: true, mode })
    expect(state.asked).toBe(0)
    expect(calls).toEqual([`set ${mode} from frame`])
    expect(modes.get(AGENT)).toBe(mode)
  })

  it('refuses what the store refuses, and says so', async () => {
    const { choice, asker } = setup({ saves: false })
    expect(await choice.choose(AGENT, 'plan', asker(true).ask)).toEqual({ ok: false, reason: 'not-saved' })
  })
})

describe('Auto for an agent whose first question was never answered with a yes', () => {
  it('asks, and a yes records it and turns Auto on, in that order', async () => {
    const { choice, modes, accepted, calls, asker } = setup()
    const { state, ask } = asker(true)
    expect(await choice.choose(AGENT, 'auto', ask)).toEqual({ ok: true, mode: 'auto' })
    expect(state.asked).toBe(1)
    expect(calls).toEqual(['accept auto', 'set auto from frame'])
    expect(modes.get(AGENT)).toBe('auto')
    expect(accepted.has(AGENT)).toBe(true)
  })

  it('leaves the mode, and records nothing, when the person cancels', async () => {
    const { choice, modes, accepted, calls, asker } = setup()
    const { state, ask } = asker(false)
    expect(await choice.choose(AGENT, 'auto', ask)).toEqual({ ok: false, reason: 'declined' })
    expect(state.asked).toBe(1)
    expect(calls).toEqual([])
    expect(modes.size).toBe(0)
    expect(accepted.size).toBe(0)
  })

  it('leaves the mode, and asks again next time, when the question could not be put or threw', async () => {
    const { choice, modes, calls } = setup()
    expect(await choice.choose(AGENT, 'auto', async () => { throw new Error('no window') })).toEqual({ ok: false, reason: 'declined' })
    expect(calls).toEqual([])
    expect(modes.size).toBe(0)
    let asked = 0
    expect(await choice.choose(AGENT, 'auto', async () => { asked += 1; return true })).toEqual({ ok: true, mode: 'auto' })
    expect(asked).toBe(1)
  })

  it('does not turn Auto on when the yes cannot be recorded', async () => {
    const { choice, modes, calls, asker } = setup({ saves: false })
    expect(await choice.choose(AGENT, 'auto', asker(true).ask)).toEqual({ ok: false, reason: 'not-saved' })
    expect(calls).toEqual(['accept auto'])
    expect(modes.size).toBe(0)
  })

  it('asks again after a cancel, since a cancel is not a yes', async () => {
    const { choice, asker } = setup()
    const no = asker(false)
    await choice.choose(AGENT, 'auto', no.ask)
    await choice.choose(AGENT, 'auto', no.ask)
    expect(no.state.asked).toBe(2)
  })

  it('asks once while its question is open, whichever window picks Auto meanwhile, and both end in Auto after the one yes', async () => {
    const { choice, modes, accepted, calls } = setup()
    let release: (answer: boolean) => void = () => {}
    let asked = 0
    const ask = async (): Promise<boolean> => { asked += 1; return await new Promise<boolean>((resolve) => { release = resolve }) }
    const first = choice.choose(AGENT, 'auto', ask)
    const second = choice.choose(AGENT, 'auto', ask)
    release(true)
    expect(await first).toEqual({ ok: true, mode: 'auto' })
    expect(await second).toEqual({ ok: true, mode: 'auto' })
    expect(asked).toBe(1)
    expect(modes.get(AGENT)).toBe('auto')
    expect(accepted.has(AGENT)).toBe(true)
    // Each picker tells the store its choice; the second finds the agent already in Auto, which the seat does not count as a change (seat-modes.test.ts).
    expect(calls.every((call) => call === 'accept auto' || call === 'set auto from frame')).toBe(true)
  })

  it('leaves both windows in the mode they had when the one open question is cancelled', async () => {
    const { choice, modes } = setup()
    let release: (answer: boolean) => void = () => {}
    const ask = async (): Promise<boolean> => await new Promise<boolean>((resolve) => { release = resolve })
    const first = choice.choose(AGENT, 'auto', ask)
    const second = choice.choose(AGENT, 'auto', ask)
    release(false)
    expect(await first).toEqual({ ok: false, reason: 'declined' })
    expect(await second).toEqual({ ok: false, reason: 'declined' })
    expect(modes.size).toBe(0)
  })

  it('keeps one agent\'s open question apart from another\'s', async () => {
    const { choice } = setup()
    const releases: Array<(answer: boolean) => void> = []
    let asked = 0
    const ask = async (): Promise<boolean> => { asked += 1; return await new Promise<boolean>((resolve) => { releases.push(resolve) }) }
    const one = choice.choose(AGENT, 'auto', ask)
    const two = choice.choose(OTHER, 'auto', ask)
    expect(asked).toBe(2)
    releases.forEach((release) => { release(true) })
    expect(await one).toEqual({ ok: true, mode: 'auto' })
    expect(await two).toEqual({ ok: true, mode: 'auto' })
  })
})

describe('Auto once the question was answered with a yes', () => {
  it('is set at once, with no question, and so is any later return to it', async () => {
    const { choice, modes, calls, asker } = setup({ accepted: true })
    const { state, ask } = asker(false)
    expect(await choice.choose(AGENT, 'auto', ask)).toEqual({ ok: true, mode: 'auto' })
    expect(await choice.choose(AGENT, 'manual', ask)).toEqual({ ok: true, mode: 'manual' })
    expect(await choice.choose(AGENT, 'auto', ask)).toEqual({ ok: true, mode: 'auto' })
    expect(state.asked).toBe(0)
    expect(calls).toEqual(['set auto from frame', 'set manual from frame', 'set auto from frame'])
    expect(modes.get(AGENT)).toBe('auto')
  })

  it('does not ask for the agent the person said yes for, but asks for another', async () => {
    const { choice, accepted, asker } = setup()
    accepted.add(AGENT)
    const { state, ask } = asker(true)
    await choice.choose(AGENT, 'auto', ask)
    expect(state.asked).toBe(0)
    await choice.choose(OTHER, 'auto', ask)
    expect(state.asked).toBe(1)
  })
})

describe('Auto picked while the agent is already in it', () => {
  it('is no change and asks nothing, even where the yes was never recorded (a mode set by the test seam)', async () => {
    const { choice, modes, calls, asker } = setup()
    modes.set(AGENT, 'auto')
    const { state, ask } = asker(false)
    expect(await choice.choose(AGENT, 'auto', ask)).toEqual({ ok: true, mode: 'auto' })
    expect(state.asked).toBe(0)
    expect(calls).toEqual(['set auto from frame'])
  })
})

describe('the modes the frame offers', () => {
  it('are the four, in the order of the table, in the words of the browser with nothing added', () => {
    const frame = modesFrame('manual')
    expect(frame.options.map((option) => option.id)).toEqual([...AGENT_MODES])
    for (const option of frame.options) {
      expect(option.label).toBe(MODE_WORDS[option.id as AgentMode].label)
      expect(option.line).toBe(MODE_WORDS[option.id as AgentMode].line)
    }
  })

  it('name the one in force, for each of the four', () => {
    for (const mode of AGENT_MODES) expect(modesFrame(mode).current).toBe(mode)
  })

  it('mark Auto, and only Auto, as the loosest', () => {
    expect(modesFrame('plan').options.filter((option) => option.loose === true).map((option) => option.id)).toEqual(['auto'])
  })
})
