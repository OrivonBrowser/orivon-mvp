// The table of what each mode does to a call of an AI agent, one cell at a time, and the words each mode is drawn with.
import { describe, expect, it } from 'vitest'
import type { AgentFloor } from '../../../standards/floors.js'
import { AGENT_MODES, callVerdict, composedReadAsks, DEFAULT_AGENT_MODE, isAgentMode, MODE_WORDS, planCardShown, staysHere } from '../modes.js'
import type { AgentMode, CallVerdict } from '../modes.js'

const FLOORS: readonly AgentFloor[] = ['free', 'gate', 'own-sheet', 'each-call']
const EFFECTS = ['none', 'local', 'network', 'account'] as const

/** Every cell of the table: the verdict of a mode for a floor and an effect. */
const TABLE: Readonly<Record<AgentMode, Readonly<Record<AgentFloor, Readonly<Record<typeof EFFECTS[number], CallVerdict>>>>>> = {
  manual: {
    free: { none: 'go', local: 'go', network: 'go', account: 'go' },
    gate: { none: 'ask', local: 'ask', network: 'ask', account: 'ask' },
    'own-sheet': { none: 'ask', local: 'ask', network: 'ask', account: 'ask' },
    'each-call': { none: 'ask', local: 'ask', network: 'ask', account: 'ask' }
  },
  edits: {
    free: { none: 'go', local: 'go', network: 'go', account: 'go' },
    gate: { none: 'go', local: 'go', network: 'ask', account: 'ask' },
    'own-sheet': { none: 'ask', local: 'ask', network: 'ask', account: 'ask' },
    'each-call': { none: 'ask', local: 'ask', network: 'ask', account: 'ask' }
  },
  plan: {
    free: { none: 'go', local: 'go', network: 'go', account: 'go' },
    gate: { none: 'refuse', local: 'refuse', network: 'refuse', account: 'refuse' },
    'own-sheet': { none: 'refuse', local: 'refuse', network: 'refuse', account: 'refuse' },
    'each-call': { none: 'refuse', local: 'refuse', network: 'refuse', account: 'refuse' }
  },
  auto: {
    free: { none: 'go', local: 'go', network: 'go', account: 'go' },
    gate: { none: 'go', local: 'go', network: 'go', account: 'go' },
    'own-sheet': { none: 'go', local: 'go', network: 'go', account: 'go' },
    'each-call': { none: 'ask', local: 'ask', network: 'ask', account: 'ask' }
  }
}

describe('what a call gets in each mode', () => {
  it.each(AGENT_MODES.flatMap((mode) => FLOORS.flatMap((floor) => EFFECTS.map((effect) => [mode, floor, effect] as const))))('%s, floor %s, effect %s', (mode, floor, effect) => {
    expect(callVerdict(mode, floor, effect)).toBe(TABLE[mode][floor][effect])
  })

  it('lets Edit automatically go only for an effect that stays on this computer, and asks for any effect it does not know', () => {
    expect(callVerdict('edits', 'gate', 'local')).toBe('go')
    expect(callVerdict('edits', 'gate', 'none')).toBe('go')
    expect(callVerdict('edits', 'gate', 'a-newer-effect')).toBe('ask')
    expect(callVerdict('edits', 'gate', '')).toBe('ask')
    expect(staysHere('local')).toBe(true)
    expect(staysHere('network')).toBe(false)
  })

  it('never lets Edit automatically skip the Account\'s or the payment\'s question, whatever the effect', () => {
    for (const effect of [...EFFECTS, 'something-new']) for (const floor of ['own-sheet', 'each-call'] as const) expect(callVerdict('edits', floor, effect)).toBe('ask')
  })

  it('leaves a free call to its grant in every mode, with no question and no refusal', () => {
    for (const mode of AGENT_MODES) expect(callVerdict(mode, 'free', 'network')).toBe('go')
  })
})

describe('whether a plan is put to the person', () => {
  it('shows the card in Manual and Edit automatically when a step still asks, and not otherwise', () => {
    for (const mode of ['manual', 'edits'] as const) {
      expect(planCardShown(mode, ['go', 'ask'])).toBe(true)
      expect(planCardShown(mode, ['go', 'go'])).toBe(false)
      expect(planCardShown(mode, [])).toBe(false)
    }
  })

  it('always shows the card in Plan, the way out of it, even for a plan whose steps all read', () => {
    expect(planCardShown('plan', [])).toBe(true)
    expect(planCardShown('plan', ['go'])).toBe(true)
    expect(planCardShown('plan', ['refuse', 'refuse'])).toBe(true)
  })

  it('never shows the card in Auto', () => {
    expect(planCardShown('auto', ['ask', 'go'])).toBe(false)
    expect(planCardShown('auto', [])).toBe(false)
  })
})

describe('whether a composed read asks', () => {
  it('asks in every mode but Auto', () => {
    expect(AGENT_MODES.map((mode) => [mode, composedReadAsks(mode)])).toEqual([['manual', true], ['edits', true], ['plan', true], ['auto', false]])
  })
})

describe('the modes and their words', () => {
  it('are four, Manual first and the default, and a value that is none of them is no mode', () => {
    expect(AGENT_MODES).toEqual(['manual', 'edits', 'plan', 'auto'])
    expect(DEFAULT_AGENT_MODE).toBe('manual')
    for (const value of AGENT_MODES) expect(isAgentMode(value)).toBe(true)
    for (const value of ['Manual', 'bypass', '', undefined, null, 1, {}, ['manual']]) expect(isAgentMode(value)).toBe(false)
  })

  it('give each mode a name and one line, in plain words, none the same as another', () => {
    expect(AGENT_MODES.map((mode) => MODE_WORDS[mode].label)).toEqual(['Manual', 'Edit automatically', 'Plan', 'Auto'])
    expect(new Set(AGENT_MODES.map((mode) => MODE_WORDS[mode].line)).size).toBe(4)
    for (const mode of AGENT_MODES) {
      expect(MODE_WORDS[mode].line.length).toBeLessThan(100)
      expect(MODE_WORDS[mode].line).toMatch(/\.$/)
    }
  })

  it('say that signing and paying still ask in Auto, whoever answers them', () => {
    expect(MODE_WORDS.auto.line).toMatch(/Signing and paying still ask you each time/)
  })
})
