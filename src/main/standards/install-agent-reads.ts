// Makes the record of what an AI agent was shown and the question asked when it composes an address, and seats it where the agent's channel, the
// providers and the agent's Stop find it. The question is the person's to answer on the tab the call began in, or the tab in front. Tied to Electron
// through `webContents` and the question panel.
import { webContents } from 'electron'
import { createAgentReads, type AgentReads, type ComposedQuestion, type ReadAnswer } from '../agent-floor/reads.js'
import { ALLOW_ONCE, composedReadQuestion } from '../agent-floor/reads-question.js'
import { seatAgentReads } from '../agent-floor/seat.js'
import { AGENT_ROW_ID } from '../../builtin-agent/declaration.js'
import type { SubsystemContext } from '../registry.js'
import { askQuestion } from '../shell/question/ask-question.js'
import { siteOfCaller } from './web-fetch/fetch-record.js'

/** Who the question names: the agent's name as its site declared it, and that site. */
function askerOf (ctx: SubsystemContext, { caller }: ComposedQuestion): { readonly name: string, readonly site?: string } {
  const name = ctx.integrations?.entries().find((entry) => entry.principal === caller)?.name ?? ''
  const site = siteOfCaller(caller)
  return { name, ...(site === undefined ? {} : { site }) }
}

async function ask (ctx: SubsystemContext, question: ComposedQuestion, signal: AbortSignal): Promise<ReadAnswer> {
  const contents = question.sender === undefined ? undefined : webContents.fromId(question.sender) ?? undefined
  const result = await askQuestion({ contents }, composedReadQuestion(askerOf(ctx, question), question.kind, question.shown, question.target), { signal })
  if (signal.aborted) return 'dismissed'
  return result.response === ALLOW_ONCE ? 'allow' : 'refuse'
}

export function installAgentReads (ctx: SubsystemContext, now: () => number): AgentReads {
  const reads = createAgentReads({
    now,
    // The registry's row, never anything a call says of itself: only the agent that comes with the browser has the person's own words.
    builtIn: (principal) => (ctx.integrations?.entries() ?? []).some((entry) => entry.builtIn === true && entry.id === AGENT_ROW_ID && entry.principal === principal),
    ask: async (question, signal) => await ask(ctx, question, signal)
  })
  seatAgentReads(reads)
  return reads
}
