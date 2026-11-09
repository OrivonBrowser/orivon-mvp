// Ending the work of the AI agent: the calls it has in flight, the panels that show it and its host, in that order, whatever the
// agent's page does meanwhile. A Stop and the Settings switch turned off both come here, and so does a quit, which ends the calls
// alone. What it did is kept for the bug report. No Electron.
import type { Principal } from '../../broker/policy/principal.js'

export type EndedBy = 'stop' | 'switch-off'

/** The last time the agent's work was ended: how, and how many code calls that cut off. */
export interface LastEnd {
  readonly by: EndedBy
  readonly calls: number
  readonly at: number
}

export interface AgentWorkDeps {
  /** Answers every call `principal` has in flight `closed`; returns how many. */
  readonly cancelCalls: (principal: Principal) => number
  /** Ends every panel that runs in the host's session. */
  readonly closePanels: (principal: Principal) => void
  /** Puts the host to sleep, its session kept; resolves once it has left. */
  readonly sleepHost: (principal: Principal) => Promise<void>
  readonly now: () => number
  readonly log: (message: string) => void
}

export interface AgentWork {
  /** Ends what `principal` is doing. Never rejects: a host that does not leave is logged, and its calls were cut off already. */
  end: (principal: Principal, by: EndedBy) => Promise<LastEnd>
  last: () => LastEnd | null
  /**
   * The browser is quitting: answers every call `principals` have in flight `closed`, at once, and ends nothing else (their panels and
   * hosts leave with the browser). A call the browser answers `closed` reads as a stop in the agent, where the loss of the model's host
   * a moment later would read as a fault. Never throws; returns how many calls it ended.
   */
  quit: (principals: readonly Principal[]) => number
}

export function createAgentWork (deps: AgentWorkDeps): AgentWork {
  let last: LastEnd | null = null
  return {
    async end (principal, by) {
      // The calls first and at once: the router answers them before anything the page does can start one more.
      let calls = deps.cancelCalls(principal)
      deps.closePanels(principal)
      last = { by, calls, at: deps.now() }
      try {
        await deps.sleepHost(principal)
      } catch (error) {
        deps.log(`[ai-agent] the host of ${principal} did not leave after it was ${by === 'stop' ? 'stopped' : 'switched off'}: ${String(error)}`)
      }
      // A call the page started between the first sweep and the host's exit is cut off with the host: it counts too.
      calls += deps.cancelCalls(principal)
      last = { by, calls, at: last.at }
      return last
    },
    last: () => last,
    quit (principals) {
      let calls = 0
      for (const principal of principals) {
        try {
          calls += deps.cancelCalls(principal)
        } catch (error) {
          deps.log(`[ai-agent] the calls of ${principal} could not be answered as the browser quit: ${String(error)}`)
        }
      }
      if (calls > 0) deps.log(`[ai-agent] the browser is quitting: ${String(calls)} ${calls === 1 ? 'call of the AI agent was' : 'calls of the AI agent were'} answered closed, so its tasks read stopped when it starts again.`)
      return calls
    }
  }
}
