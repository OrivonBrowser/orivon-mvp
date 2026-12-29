// The person's choice of an agent's mode in the frame of its panel: what the frame offers (the four modes in the browser's words, the current one, the loosest
// marked) and what a choice does. Pure over its dependencies: the seat's functions and the question are handed in. The frame's page only names a mode; whether
// it is one of the four, whether Auto's first question is due and what the answer does are decided here, in main.
import type { Principal } from '../../broker/policy/principal.js'
import { AGENT_MODES, isAgentMode, LOOSEST_AGENT_MODE, MODE_WORDS } from '../agent-floor/modes.js'
import type { AgentMode, ModeOrigin } from '../agent-floor/modes.js'
import type { ModeResult } from '../agent-floor/mode-store.js'
import type { GuestModes } from '../side-panel/side-panel-host.js'

/** What the frame draws for the modes: each with its label and line from `MODE_WORDS`, the one the agent is in, and the loosest marked. */
export function modesFrame (current: AgentMode): GuestModes {
  return {
    current,
    options: AGENT_MODES.map((id) => ({ id, label: MODE_WORDS[id].label, line: MODE_WORDS[id].line, ...(id === LOOSEST_AGENT_MODE ? { loose: true as const } : {}) }))
  }
}

/** `unknown-mode`: the request names none of the four; `declined`: the person did not turn Auto on; the rest are the store's own refusals. */
export type ModeChosen = ModeResult | { readonly ok: false, readonly reason: 'declined' }

export interface ModeChoiceDeps {
  readonly modeOf: (principal: Principal) => AgentMode
  readonly setMode: (principal: Principal, mode: AgentMode, origin: ModeOrigin) => ModeResult
  readonly autoAccepted: (principal: Principal) => boolean
  readonly acceptAuto: (principal: Principal) => ModeResult
}

export interface ModeChoice {
  /**
   * The person picked `mode` in a frame of the agent `principal`. A value that is none of the four changes nothing. Auto, for an agent whose first question
   * the person has not answered with a yes, is first put to them through `askAuto`, which resolves true only for their press on its yes: anything else leaves the
   * mode where it is. The question is asked once at a time for an agent, so a second window picking Auto while it is open joins that answer.
   */
  choose (principal: Principal, mode: unknown, askAuto: () => Promise<boolean>): Promise<ModeChosen>
}

export function createModeChoice (deps: ModeChoiceDeps): ModeChoice {
  const asking = new Map<Principal, Promise<boolean>>()

  function ask (principal: Principal, askAuto: () => Promise<boolean>): Promise<boolean> {
    const open = asking.get(principal)
    if (open !== undefined) return open
    const answer = askAuto().catch(() => false).finally(() => { asking.delete(principal) })
    asking.set(principal, answer)
    return answer
  }

  return {
    async choose (principal, mode, askAuto) {
      if (!isAgentMode(mode)) return { ok: false, reason: 'unknown-mode' }
      if (mode === LOOSEST_AGENT_MODE && deps.modeOf(principal) !== mode && !deps.autoAccepted(principal)) {
        if (!await ask(principal, askAuto)) return { ok: false, reason: 'declined' }
        const accepted = deps.acceptAuto(principal)
        if (!accepted.ok) return accepted
      }
      return deps.setMode(principal, mode, 'frame')
    }
  }
}
