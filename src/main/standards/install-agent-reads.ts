// Makes the record of what an AI agent was shown and the question asked when it composes an address, and seats it where the agent's channel and the
// agent's Stop find it. The question is the person's to answer on the tab in front. Tied to Electron through `webContents` and the question panel.
import { createAgentReads, type AgentReads, type ComposedQuestion, type ReadAnswer } from '../agent-floor/reads.js'
import { ALLOW_ONCE, composedReadQuestion } from '../agent-floor/reads-question.js'
import { modeOf, seatAgentReads } from '../agent-floor/seat.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { SubsystemContext } from '../registry.js'
import { askQuestion } from '../shell/question/ask-question.js'
import { askerOf, isBuiltInAgent } from './asker-of.js'

async function ask (ctx: SubsystemContext, question: ComposedQuestion, signal: AbortSignal): Promise<ReadAnswer> {
  const result = await askQuestion({}, composedReadQuestion(askerOf(ctx, question.caller), question.kind, question.shown, question.target), { signal })
  if (signal.aborted) return 'dismissed'
  return result.response === ALLOW_ONCE ? 'allow' : 'refuse'
}

export function installAgentReads (ctx: SubsystemContext, view: Pick<StandardRegistryView, 'lookup'>, now: () => number): AgentReads {
  const reads = createAgentReads({
    now,
    view,
    // The registry's row, never anything a call says of itself: only the agent that comes with the browser has the person's own words.
    builtIn: (principal) => isBuiltInAgent(ctx, principal),
    // Auto is the person's choice not to be asked about an address the model composed.
    mode: modeOf,
    ask: async (question, signal) => await ask(ctx, question, signal)
  })
  seatAgentReads(reads)
  return reads
}
