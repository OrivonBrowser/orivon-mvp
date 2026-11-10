// Keeps a local node's utility process running (process-supervisor.ts). The
// node only reports; nothing asks it anything.

import { chainCallFits } from '../../protocols/local-node/chain-limits.js'
import type { NodeIdentity } from '../../protocols/local-node/kind.js'
import type { FailureStage, FromNode, LocalNodeConfig } from '../../protocols/local-node/protocol.js'
import { isFromNode } from './host-messages.js'
import { ProcessSupervisor } from './process-supervisor.js'
import type { ProcessDeps, ProcessEvents } from './process-supervisor.js'

/** The stages after which a restart would fail the same way: the node stays down until it is asked for again. */
const UNRECOVERABLE: ReadonlySet<FailureStage> = new Set(['artifact', 'compile', 'port'])

export interface LocalNodeEvents extends ProcessEvents {
  /** The node said why it cannot run, before `down` reports it. */
  failed?: (stage: FailureStage) => void
  listening: () => void
  peers: (count: number) => void
  ready: (peers: number) => void
  /** A routed node wants to know where its tunnel is; the answer goes back with the same id. */
  routeAsk?: (id: number) => void
  /** The node wants one function of the chain; the answer goes back with the same id. */
  chainCall?: (call: { readonly id: number, readonly fn: string, readonly args: readonly unknown[] }) => void
  /** The node asked for one function of the chain with arguments over the bound: the call was dropped unread, and nothing is sent back. */
  chainDropped?: (fn: string) => void
}

export type LocalNodeSupervisorDeps = ProcessDeps<LocalNodeConfig, LocalNodeEvents>

export class LocalNodeSupervisor extends ProcessSupervisor<LocalNodeConfig, FromNode, LocalNodeEvents> {
  private readonly noun: string

  constructor (deps: LocalNodeSupervisorDeps, identity: NodeIdentity) {
    super(deps, { noun: identity.noun, log: `[${identity.name}]`, quietDrops: true })
    this.noun = identity.noun
  }

  protected accepts (message: unknown): message is FromNode {
    return isFromNode(message)
  }

  protected receive (message: FromNode): void {
    const { events } = this.deps
    switch (message.type) {
      case 'listening': events.listening(); break
      case 'peers': events.peers(message.count); break
      case 'ready': events.ready(message.peers); break
      case 'route-ask': events.routeAsk?.(message.id); break
      case 'chain-call':
        // The first thing done with it: the node's process is a program hostile peers steer, and what it posted is already in this process's memory.
        if (!chainCallFits(message.args)) events.chainDropped?.(message.fn)
        else events.chainCall?.({ id: message.id, fn: message.fn, args: message.args })
        break
      case 'failed':
        // A node that cannot run would otherwise live on, doing nothing.
        events.failed?.(message.stage)
        this.fail(`the ${this.noun} could not run (${message.stage}): ${message.message}`, !UNRECOVERABLE.has(message.stage))
        break
    }
  }
}
