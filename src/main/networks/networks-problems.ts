// The failure a card says, as a problem to note, so a report can be about it. Pure: the card and the facts it was built
// from come in and the problem comes out; networks-source.ts notes it (diagnostics/problem-hook.ts). Only the Nym tunnel's card is noted here: a node's card is
// noted as an integration is (`../integrations/integration-problems.ts`), by its row's id with the health's reason, so the Health view of the Integrations page shares its note.

import type { NewProblem } from '../diagnostics/problem-notes.js'
import type { NetworkCard, NetworkFacts, ProcessFacts } from './networks-view.js'

/** A tunnel's state as the source holds it: the state word, and the sentence that says why when it failed. */
interface Stated {
  readonly state: string
  readonly reason?: string
}

/** A short reason for a failure from the words that say it: the exit code, or the stage a node says it stopped at; else the state it is in. */
export function reasonCode (words: string, state: string): string {
  const exit = /exited with code (-?\d+)/.exec(words)?.[1]
  if (exit !== undefined) return `exit-${exit}`
  const stage = /could not run \((\w+)\)/.exec(words)?.[1]
  return stage === undefined ? state : `stage-${stage}`
}

const stateLine = ({ state, reason }: Stated): string => `state ${state}${reason === undefined ? '' : `: ${reason}`}`
const startedLine = (process: ProcessFacts | undefined): string[] => process?.startedAt === undefined ? [] : [`process started ${new Date(process.startedAt).toISOString()}`]

/** What the source knows of the failure: the whole reason, which can name a server the person typed and so reaches only the log, and what the tunnel had done. */
function detailOf (facts: NetworkFacts['nym'], stated: Stated): string {
  const { tunnels, process } = facts
  return [stateLine(stated), `${String(tunnels.ready)} tunnels open, ${String(tunnels.connecting)} connecting`, ...startedLine(process)].join('\n')
}

/**
 * The problem to note for the Nym card when it failed while switched on, or undefined for any other card. The summary is the card's name
 * and status only: the note under them is the tunnel's own reason, which can name a server the person typed or change with every
 * retry, so it goes into the detail, which reaches the log and not the report's `diagnostics` block.
 */
export function problemOf (card: NetworkCard, facts: NetworkFacts): NewProblem | undefined {
  if (card.tone !== 'bad' || card.id !== 'nym') return undefined
  const stated: Stated = facts.nym.state
  return {
    area: 'nym-tunnel',
    summary: `${card.name}: ${card.status}.`,
    code: reasonCode(stated.reason ?? '', stated.state),
    detail: detailOf(facts.nym, stated)
  }
}
