// The floors of an AI agent's calls, applied where the call leaves the agent's host and before any router sees it. Whether a call needs the
// person is decided by the section of its group and its effect (src/standards/floors.ts), never by anything the agent says; the plan the agent
// declares only tells the person what it intends. A call that needs the person goes through only on the person's press: no model, provider or
// setting answers for them. A no reaches the agent as `denied`, the same whichever question it was, so it learns no more than that the person
// did not allow it. The person's mode for the agent (modes.ts) decides which of these questions are asked: Manual asks them all, and the others
// answer some themselves, which is counted; none answers for a payment or a signature. No Electron: the questions are handed in.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Section } from '../../standards/floors.js'
import { callViewOf, type CallView } from '../../standards/call-view.js'
import type { ConfirmSpec } from '../shell/confirm-sheet/confirm-spec.js'
import type { Asker } from './asker-words.js'
import { agentConfirmSpec, type FactsDecoder } from './agent-confirm.js'
import type { AgentCounts, AskOutcome } from './counts.js'
import { callVerdict, DEFAULT_AGENT_MODE, planCardShown, type AgentMode, type CallVerdict, type PlanExit } from './modes.js'
import type { CardStep, PlanCard } from './plan-card.js'
import { createAgentPlans, readPlan, type AgentPlans, type PlanStep, type PlanView } from './plan.js'

/** Calls of one agent waiting for the person's answers at once; past it a call is refused `limit`. */
export const MAX_WAITING = 4

/** `go-edits` is the third press of the card that ends Plan mode, Go ahead and edit automatically. */
export type PlanAnswer = 'go' | 'go-edits' | 'not-now' | 'closed'
export type CallAnswer = 'confirm' | 'reject' | 'closed'

/** The two questions the person answers; the shell supplies them. */
export interface AgentAsks {
  planCard (card: PlanCard, signal: AbortSignal): Promise<PlanAnswer>
  confirm (spec: ConfirmSpec, signal: AbortSignal): Promise<CallAnswer>
}

/** The person's mode for each agent, and the one change the gate makes to it: the press on the card that ends Plan mode. */
export interface AgentModes {
  readonly modeOf: (principal: Principal) => AgentMode
  /** Whether the mode was changed and saved. */
  readonly switchTo: (principal: Principal, mode: PlanExit) => boolean
}

export interface AgentCall {
  readonly principal: Principal
  readonly code: string
  readonly fn: string
  readonly args: readonly unknown[]
  /** Fires when the call is no longer wanted. */
  readonly signal: AbortSignal
}

export interface AgentGateDeps {
  readonly view: PlanView
  /** The name and site of the AI agent `principal` is, or undefined when it is not one: the registry's record, never a message of the page. */
  readonly agentNamed: (principal: Principal) => Asker | undefined
  /** The questions, read each time because the shell seats them after the standards; none seated, nothing is asked and nothing goes through. */
  readonly asks: () => AgentAsks | undefined
  readonly now: () => number
  readonly decode: FactsDecoder
  readonly counts?: AgentCounts
  /** The modes, read at each call. Left out, every agent is in Manual. */
  readonly modes?: AgentModes
}

export interface AgentGate {
  isAgent (principal: Principal): boolean
  /** The plan the agent declares: resolves when the person pressed Go ahead (or the plan holds nothing that asks them). */
  declare (principal: Principal, steps: unknown, declaresUse: (code: string) => boolean, signal: AbortSignal): Promise<void>
  /** Resolves when `call` may go on to the router; rejects `denied` when the person did not allow it. */
  admit (call: AgentCall): Promise<void>
  /** Stop or the switch: every question open for `principal` closes, its plan ends and the calls waiting are refused `closed`. Returns how many were waiting. */
  end (principal: Principal): number
  /** The plans accepted, for the tests and for nothing else. */
  readonly plans: AgentPlans
}

interface Held {
  tail: Promise<void>
  waiting: number
  declaring: boolean
  stopped: AbortController
}

/** The agent as the card and the sheet name it. */
const cardAgent = ({ name, site }: Asker): { readonly agent: string, readonly site?: string } => ({ agent: name, ...(site === undefined ? {} : { site }) })

const denied = (): Error => fail('denied', 'this call is not allowed')
const closed = (): Error => fail('closed', 'the call is no longer wanted')

export function createAgentGate (deps: AgentGateDeps): AgentGate {
  const plans = createAgentPlans(deps.now)
  const agents = new Map<Principal, Held>()

  function held (principal: Principal): Held {
    let state = agents.get(principal)
    if (state === undefined) {
      state = { tail: Promise.resolve(), waiting: 0, declaring: false, stopped: new AbortController() }
      agents.set(principal, state)
    }
    return state
  }

  /**
   * Runs `work` after every question of this agent asked before it has ended, so the person is asked one thing at a time. The Stop that counts
   * is the one in force when the call arrived: a call waiting its turn when the person stops the agent never asks anything afterwards.
   */
  async function inTurn<T> (state: Held, callerSignal: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (state.waiting >= MAX_WAITING) throw fail('limit', 'too many calls are waiting for an answer')
    state.waiting += 1
    const signal = AbortSignal.any([callerSignal, state.stopped.signal])
    const turn = async (): Promise<T> => await work(signal)
    const run = state.tail.then(turn, turn)
    state.tail = run.then(() => undefined, () => undefined)
    try {
      return await run
    } finally {
      state.waiting -= 1
    }
  }

  function note (kind: 'plan' | 'confirm', outcome: AskOutcome, sections: readonly Section[]): void {
    deps.counts?.note(kind, outcome, sections)
  }

  const modeOf = (principal: Principal): AgentMode => deps.modes?.modeOf(principal) ?? DEFAULT_AGENT_MODE
  const verdictOf = (mode: AgentMode, call: CallView): CallVerdict => callVerdict(mode, call.floor, call.effect)

  /** Asks the person; a question that could not be asked is no answer, so nothing goes through, and the agent hears the same refusal as for a no. */
  async function ask<T extends string> (signal: AbortSignal, run: (asks: AgentAsks) => Promise<T>): Promise<T | 'closed'> {
    const asks = deps.asks()
    if (asks === undefined) throw denied()
    try {
      return await run(asks)
    } catch {
      throw signal.aborted ? closed() : denied()
    }
  }

  /**
   * A step as the card says it: whether it asks each time in the mode the card is for. The card that ends Plan mode says it as Manual does, since that is
   * what Go ahead leaves, and marks the steps that Edit automatically lets go.
   */
  function cardStep (mode: AgentMode, call: CallView, step: PlanStep, added?: true): CardStep {
    const asks = verdictOf(mode === 'plan' ? 'manual' : mode, call) === 'ask'
    const stays = mode === 'plan' && call.floor !== 'free' && verdictOf('edits', call) === 'go'
    return { words: call.groupWords, fn: step.fn, why: step.why, asks, ...(stays ? { stays } : {}), ...(added === undefined ? {} : { added }) }
  }

  /** The accepted steps as the card says them; a step whose function is no longer known is left out, since nothing could be asked about it. */
  function cardSteps (mode: AgentMode, steps: readonly PlanStep[]): CardStep[] {
    return steps.flatMap((step) => {
      const call = callViewOf(deps.view, step.code, step.fn)
      return call === null ? [] : [cardStep(mode, call, step)]
    })
  }

  /** The person's press on the card that ends Plan mode moves the agent to the mode it names, and the plan is accepted only if that was saved. */
  function leavePlanning (principal: Principal, answer: PlanAnswer): boolean {
    return deps.modes?.switchTo(principal, answer === 'go-edits' ? 'edits' : 'manual') === true
  }

  /** An answer that is not a press ends the call: `closed` when the question was closed or the call is no longer wanted, else `denied`, which is all a no says. */
  const outcomeOf = (answer: string, signal: AbortSignal): AskOutcome => signal.aborted || answer === 'closed' ? 'closed' : 'declined'
  const refusalOf = (answer: string, signal: AbortSignal): Error => outcomeOf(answer, signal) === 'closed' ? closed() : denied()

  function ended (signal: AbortSignal): void {
    if (signal.aborted) throw closed()
  }

  /** Whether the person's mode answers the call itself: returns when it lets the call go, throws `denied` when it refuses it, and is false when the call asks. Each is counted. */
  function settled (principal: Principal, view: CallView): boolean {
    const mode = modeOf(principal)
    const verdict = verdictOf(mode, view)
    if (verdict === 'ask') return false
    deps.counts?.answered(mode, verdict === 'go' ? 'went' : 'refused', [view.section])
    if (verdict === 'refuse') throw denied()
    return true
  }

  return {
    plans,
    isAgent: (principal) => deps.agentNamed(principal) !== undefined,

    async declare (principal, declared, declaresUse, callerSignal) {
      const agent = deps.agentNamed(principal)
      if (agent === undefined) throw denied()
      const read = readPlan(declared, deps.view, declaresUse)
      if (!read.ok) throw fail('invalid', read.reason)
      const state = held(principal)
      if (state.declaring) throw fail('limit', 'a plan is waiting for the person')
      // A plan the agent declares takes the place of the one before it, whatever the person answers to the new one.
      plans.end(principal)
      const mode = modeOf(principal)
      const views = read.steps.map((step) => ({ step, call: callViewOf(deps.view, step.code, step.fn) }))
      const asking = views.flatMap(({ call }) => call === null || call.floor === 'free' ? [] : [call])
      const sections = asking.map((call) => call.section)
      const verdicts = views.flatMap((entry) => entry.call === null ? [] : [verdictOf(mode, entry.call)])
      if (!planCardShown(mode, verdicts)) {
        // What Manual would have put to the person is answered by the mode, but for the steps that still ask, each at its call. Such a plan is not kept as accepted: it covers nothing if the person later asks again.
        if (asking.length === 0) plans.accept(principal, read.steps)
        else deps.counts?.answered(mode, 'went', asking.filter((call) => verdictOf(mode, call) === 'go').map((call) => call.section))
        return
      }
      state.declaring = true
      try {
        await inTurn(state, callerSignal, async (signal) => {
          ended(signal)
          const card: PlanCard = { ...cardAgent(agent), steps: views.flatMap((entry) => entry.call === null ? [] : [cardStep(mode, entry.call, entry.step)]), changed: false, ...(mode === 'manual' ? {} : { mode }) }
          const answer = await ask(signal, async (asks) => await asks.planCard(card, signal))
          if ((answer === 'go' || answer === 'go-edits') && !signal.aborted) {
            if (mode === 'plan' && !leavePlanning(principal, answer)) {
              note('plan', 'closed', sections)
              throw denied()
            }
            plans.accept(principal, read.steps)
            note('plan', 'accepted', sections)
            return
          }
          note('plan', outcomeOf(answer, signal), sections)
          throw refusalOf(answer, signal)
        })
      } finally {
        state.declaring = false
      }
    },

    async admit (call) {
      const agent = deps.agentNamed(call.principal)
      if (agent === undefined) return
      const view = callViewOf(deps.view, call.code, call.fn)
      if (view === null) throw denied()
      if (view.floor === 'free') return
      // A mode that answers by itself does so at once, with no place in the line. A call that asks is decided again at its turn, when the person may have changed the mode.
      if (settled(call.principal, view)) return
      const state = held(call.principal)
      await inTurn(state, call.signal, async (signal) => {
        ended(signal)
        if (settled(call.principal, view)) return
        const mode = modeOf(call.principal)
        let step = plans.covers(call.principal, view.moduleCode, view.fn)
        // Auto draws no plan card: what still asks there is asked once, on the sheet of the call.
        if (step === undefined && mode !== 'auto') {
          const accepted = plans.accepted(call.principal)
          const added: PlanStep = { code: view.moduleCode, fn: view.fn, why: '' }
          const card: PlanCard = { ...cardAgent(agent), steps: [...cardSteps(mode, accepted), cardStep(mode, view, added, true)], changed: true, ...(mode === 'manual' ? {} : { mode }) }
          const answer = await ask(signal, async (asks) => await asks.planCard(card, signal))
          if ((answer !== 'go' && answer !== 'go-edits') || signal.aborted) {
            note('plan', outcomeOf(answer, signal), [view.section])
            throw refusalOf(answer, signal)
          }
          note('plan', 'accepted', [view.section])
          plans.accept(call.principal, [...accepted, added])
          step = added
        }
        // The Account's or the payment's own sheet is the confirmation of these, for every caller. No plan stands for the confirmation of any other call.
        if (view.floor === 'own-sheet') return
        const spec = agentConfirmSpec({ ...cardAgent(agent), call: view, args: call.args, why: step?.why ?? '', decode: deps.decode })
        const answer = await ask(signal, async (asks) => await asks.confirm(spec, signal))
        if (answer !== 'confirm' || signal.aborted) {
          note('confirm', outcomeOf(answer, signal), [view.section])
          throw refusalOf(answer, signal)
        }
        note('confirm', 'accepted', [view.section])
      })
    },

    end (principal) {
      const state = agents.get(principal)
      plans.end(principal)
      if (state === undefined) return 0
      const waiting = state.waiting
      state.stopped.abort()
      state.stopped = new AbortController()
      return waiting
    }
  }
}
