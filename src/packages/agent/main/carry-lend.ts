// The Electron half of the move of the agent's kept data (`carry.ts`): a hidden page at each address, in that address's own session, and
// the move made before the host of the new address first loads, through the offer a host asks for at each of its starts. The offer itself
// stays empty: the agent's pages ask for nothing. A private session moves nothing. Tied to Electron through the two sessions.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { session, WebContentsView } from 'electron'
import type { Session } from 'electron'
import { hostPrincipal } from '../../../broker/policy/principal.js'
import { EARLIER_AGENT_ORIGIN } from '../listing.js'
import { noteProblem } from '../../../main/diagnostics/problem-hook.js'
import { CARRY_AREA } from '../../../main/integration-host/carry-offer.js'
import { lendDeleteKeptElsewhere, lendHostOffer } from '../../../main/integration-host/host-offer-hook.js'
import { partitionOfKind } from '../../../main/integration-host/host-partition.js'
import { markIntegrationHost } from '../../../main/integration-host/host-view.js'
import { lendSiteDeleted } from '../../../main/web3site-data/site-deleted-hook.js'
import { agentCarry } from './carry.js'
import type { AgentCarry } from './carry.js'
import { readDatabases, writeDatabases } from './carry-pages.js'
import type { ReadAnswer, WriteAnswer } from './carry-pages.js'

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const AGENT_NOT_MOVED_WORDS = "The AI agent's conversations and files were left where they are, at the address it had before"

/** The address the agent had, whose storage is moved. */
const OLD_ORIGIN = EARLIER_AGENT_ORIGIN

export interface AgentAddress {
  readonly origin: string
  readonly declarationId: string
}

/** Runs `source`, an expression, in an empty document of `origin` in `target`, answered by the browser itself: nothing is asked of the network. */
export async function inPageOf (target: Session, origin: string, source: string): Promise<unknown> {
  if (target.protocol.isProtocolHandled('https')) target.protocol.unhandle('https')
  target.protocol.handle('https', () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }))
  const view = new WebContentsView({ webPreferences: { session: target, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  markIntegrationHost(view.webContents)
  try {
    await view.webContents.loadURL(`${origin}/`)
    return await view.webContents.executeJavaScript(source)
  } finally {
    view.webContents.close()
    target.protocol.unhandle('https')
  }
}

export interface LendAgentCarry {
  /** The profile's folder. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** The address the agent's host has now. */
  readonly to: AgentAddress
}

/** The move for the address `to`, and the removal that takes its place; nothing to call in a private session or without a profile's folder. */
export function agentCarryFor ({ folder, isPrivate, to }: LendAgentCarry): AgentCarry | undefined {
  if (isPrivate || folder === undefined) return undefined
  const from = partitionOfKind('installed', OLD_ORIGIN, to.declarationId)
  const into = partitionOfKind('installed', to.origin, to.declarationId)
  if (from === null || into === null || from === into) return undefined
  const read = async (partition: string, origin: string): Promise<ReadAnswer> =>
    await inPageOf(session.fromPartition(partition), origin, `(${readDatabases.toString()})()`) as ReadAnswer
  return agentCarry({
    folder,
    hasOld: async () => existsSync(join(folder, 'Partitions', from.slice('persist:'.length))),
    readOld: async () => await read(from, OLD_ORIGIN),
    writeNew: async (text, merged) => await inPageOf(session.fromPartition(into), to.origin, `(${writeDatabases.toString()})(${JSON.stringify(text)}, ${JSON.stringify(merged)})`) as WriteAnswer,
    readNew: async () => await read(into, to.origin),
    clearOld: async () => { await session.fromPartition(from).clearStorageData() },
    refuse: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: AGENT_NOT_MOVED_WORDS }) },
    say: (line) => { console.log(line) }
  })
}

/**
 * Lends the host at `to` the move: made as that host first starts, and waited for, so the new page never writes beside data still to come. "Delete its data" and the
 * removal of the agent delete what was still to be moved, which no other button reaches.
 */
export function lendAgentCarry (inputs: LendAgentCarry): void {
  const principal = hostPrincipal(inputs.to.origin, inputs.to.declarationId)
  const carry = agentCarryFor(inputs)
  if (principal === null || carry === undefined) return
  lendHostOffer(principal, async () => {
    await carry.move()
    return undefined
  })
  lendDeleteKeptElsewhere(principal, carry.remove)
  lendSiteDeleted(principal, async (ended) => { if (ended.includes(principal)) await carry.remove() })
}
