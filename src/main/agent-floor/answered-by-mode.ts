// Whether the person's mode answers one of the browser's questions about a call an AI agent makes, so that every such question asks the same thing: the
// caller is an agent the registry says is one, and the person put it in Auto. A site, an integration and an agent in any other mode are asked as ever. The
// answer is counted, so call it only where the question would have been drawn, and keep nothing an Auto answer gave: the same question asks again in Manual.
import { agentFloors, modeOf } from './seat.js'
import type { AutoAnswer } from './modes.js'

/** True when `question` of `caller`'s call is answered by Auto and so is not asked. Never true before the gate is seated, or for a caller that is no agent. */
export function answeredByMode (caller: string, question: AutoAnswer): boolean {
  const floors = agentFloors()
  if (floors === undefined || !floors.gate.isAgent(caller)) return false
  if (modeOf(caller) !== 'auto') return false
  floors.counts.autoAnswered(question)
  return true
}
