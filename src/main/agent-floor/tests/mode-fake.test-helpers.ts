// What the tests of the questions Auto answers share: a stand-in for `answeredByMode` that answers as the browser's does for one agent (only that agent, only
// in Auto), whose mode a test can change between two calls, and that notes each question put to it with the caller's name.
import { AGENT_MODES } from '../modes.js'
import type { AgentMode, AnsweredByMode, AutoAnswer } from '../modes.js'

export const AGENT = 'integration:https://agent.example#helper'

export interface ModeFake {
  /** The mode the agent is in now. */
  mode: AgentMode
  readonly answeredBy: AnsweredByMode
  /** Each question put to it, in order. */
  readonly asked: Array<{ readonly caller: string, readonly question: AutoAnswer }>
}

export function modeFake (mode: AgentMode, agent = AGENT): ModeFake {
  const fake: ModeFake = {
    mode,
    asked: [],
    answeredBy: (caller, question) => {
      fake.asked.push({ caller, question })
      return caller === agent && fake.mode === 'auto'
    }
  }
  return fake
}

/** The modes in which the browser asks as it always did. */
export const ASKING_MODES: readonly AgentMode[] = AGENT_MODES.filter((mode) => mode !== 'auto')
