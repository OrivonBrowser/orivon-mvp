// The table of what each mode does to a call of an AI agent, as the browser's gate and the agent's package both read it from here.
import { describe, expect, it } from 'vitest'
import { AGENT_MODES } from '../../contracts/index.js'
import type { AgentMode } from '../../contracts/index.js'
import { callVerdict, staysHere } from '../agent-modes.js'
import type { CallVerdict } from '../agent-modes.js'
import type { AgentFloor } from '../floors.js'

const FLOORS: readonly AgentFloor[] = ['free', 'gate', 'own-sheet', 'each-call']
const EFFECTS = ['none', 'local', 'network', 'account'] as const

/** The verdict of each mode for a floor, and for the effects `none`, `local`, `network` and `account` in that order. */
const TABLE: Readonly<Record<AgentMode, Readonly<Record<AgentFloor, readonly CallVerdict[]>>>> = {
  manual: { free: ['go', 'go', 'go', 'go'], gate: ['ask', 'ask', 'ask', 'ask'], 'own-sheet': ['ask', 'ask', 'ask', 'ask'], 'each-call': ['ask', 'ask', 'ask', 'ask'] },
  edits: { free: ['go', 'go', 'go', 'go'], gate: ['go', 'go', 'ask', 'ask'], 'own-sheet': ['ask', 'ask', 'ask', 'ask'], 'each-call': ['ask', 'ask', 'ask', 'ask'] },
  plan: { free: ['go', 'go', 'go', 'go'], gate: ['refuse', 'refuse', 'refuse', 'refuse'], 'own-sheet': ['refuse', 'refuse', 'refuse', 'refuse'], 'each-call': ['refuse', 'refuse', 'refuse', 'refuse'] },
  auto: { free: ['go', 'go', 'go', 'go'], gate: ['go', 'go', 'go', 'go'], 'own-sheet': ['go', 'go', 'go', 'go'], 'each-call': ['ask', 'ask', 'ask', 'ask'] }
}

describe('what a call of an AI agent gets in each mode', () => {
  it.each(AGENT_MODES.flatMap((mode) => FLOORS.map((floor) => [mode, floor] as const)))('%s, floor %s', (mode, floor) => {
    expect(EFFECTS.map((effect) => callVerdict(mode, floor, effect))).toEqual(TABLE[mode][floor])
  })

  it('leaves a free call to its grant in every mode, whatever its effect', () => {
    for (const mode of AGENT_MODES) expect(callVerdict(mode, 'free', 'a-newer-effect')).toBe('go')
  })

  it('lets Edit automatically go only for an effect that stays on this computer, and asks for one it does not know', () => {
    expect(callVerdict('edits', 'gate', 'a-newer-effect')).toBe('ask')
    expect(callVerdict('edits', 'gate', '')).toBe('ask')
    expect(callVerdict('edits', 'own-sheet', 'local')).toBe('ask')
  })

  it('names the effects that stay here as none and local, and no other', () => {
    expect([...EFFECTS, 'a-newer-effect'].filter(staysHere)).toEqual(['none', 'local'])
  })
})
