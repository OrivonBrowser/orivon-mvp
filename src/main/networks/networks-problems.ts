// The failure a card says, as a problem to note, so a report can be about it. Pure: the card and the facts it was built
// from come in and the problem comes out; networks-source.ts notes it (diagnostics/problem-hook.ts).

import type { NewProblem } from '../diagnostics/problem-notes.js'
import { bytesWords } from './networks-view.js'
import type { NetworkCard, NetworkFacts, NetworkId, ProcessFacts } from './networks-view.js'

const AREAS: Readonly<Record<NetworkId, string>> = { 'light-client': 'light-client', ipfs: 'ipfs-node', swarm: 'swarm-node', nym: 'nym-tunnel' }

/** A node's state as the source holds it: the state word, and the sentence that says why when it failed. */
interface Stated {
  readonly state: string
  readonly reason?: string
}

function statedOf (card: NetworkCard, facts: NetworkFacts): Stated {
  switch (card.id) {
    case 'light-client': return { state: facts.lightClient.view.state, reason: facts.lightClient.view.summary }
    case 'ipfs':
    case 'swarm': return facts[card.id].state
    case 'nym': return facts.nym.state
  }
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

/** What the source knows of the failure: the whole reason, which can name a server the person typed and so reaches only the log, and what the node had done. */
function detailOf (card: NetworkCard, facts: NetworkFacts, stated: Stated): string {
  switch (card.id) {
    case 'light-client': {
      const { view, process } = facts.lightClient
      return [stateLine(stated), view.checkpoint, ...(view.block === undefined ? [] : [`last verified block ${String(view.block)}`]), ...startedLine(process)].join('\n')
    }
    case 'ipfs':
    case 'swarm': {
      const node = facts[card.id]
      return [stateLine(stated), ...(node.through === undefined ? [] : [`connects through ${node.through.name}`]), `${String(node.traffic.active)} requests now, ${bytesWords(node.traffic.bytes)} read this session`, ...startedLine(node.process)].join('\n')
    }
    case 'nym': {
      const { tunnels, process } = facts.nym
      return [stateLine(stated), `${String(tunnels.ready)} tunnels open, ${String(tunnels.connecting)} connecting`, ...startedLine(process)].join('\n')
    }
  }
}

/**
 * The problem to note for a card that failed while switched on, or undefined for any other card. The summary is the card's name
 * and status only: the note under them is the node's own reason, which can name a server the person typed or change with every
 * retry, so it goes into the detail, which reaches the log and not the report's `diagnostics` block.
 */
export function problemOf (card: NetworkCard, facts: NetworkFacts): NewProblem | undefined {
  if (card.tone !== 'bad') return undefined
  const stated = statedOf(card, facts)
  return {
    area: AREAS[card.id],
    summary: `${card.name}: ${card.status}.`,
    code: reasonCode(stated.reason ?? '', stated.state),
    detail: detailOf(card, facts, stated)
  }
}
