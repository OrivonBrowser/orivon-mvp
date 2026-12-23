// Keeps a local node's utility process running (process-supervisor.ts). The
// node only reports; nothing asks it anything.

import type { NodeIdentity } from '../../protocols/local-node/kind.js'
import type { FailureStage, FromNode, LocalNodeConfig, NodeDnsReading, SignInAsk } from '../../protocols/local-node/protocol.js'
import { isFromNode } from './host-messages.js'
import { ProcessSupervisor } from './process-supervisor.js'
import type { ProcessDeps, ProcessEvents } from './process-supervisor.js'

/** The stages after which a restart would fail the same way: the node stays down until it is asked for again. */
const UNRECOVERABLE: ReadonlySet<FailureStage> = new Set(['artifact', 'compile', 'port'])

export interface LocalNodeEvents extends ProcessEvents {
  /** The node said why it cannot run, before `down` reports it. */
  failed?: (stage: FailureStage) => void
  listening: () => void
  dns?: (reading: NodeDnsReading) => void
  peers: (count: number) => void
  ready: (peers: number) => void
  /** A routed node wants to know where its tunnel is; the answer goes back with the same id. */
  routeAsk?: (id: number) => void
  /** A proxied node wants to know which way the system sends a connection; the answer goes back with the same id. */
  wayAsk?: (id: number, host: string, port: number) => void
  /** None of the peers the node dialled answered. */
  noPeerReached?: () => void
  /** The system's proxy asks a proxied node for a sign-in; the answer goes back with the same id. */
  signInAsk?: (id: number, ask: SignInAsk) => void
  /** The system's proxy asked the node for a sign-in nobody gave, or for one of a kind the node cannot give. */
  proxySignIn?: (unsupported: boolean) => void
}

export type LocalNodeSupervisorDeps = ProcessDeps<LocalNodeConfig, LocalNodeEvents>

export class LocalNodeSupervisor extends ProcessSupervisor<LocalNodeConfig, FromNode, LocalNodeEvents> {
  private readonly noun: string

  constructor (deps: LocalNodeSupervisorDeps, identity: NodeIdentity) {
    super(deps, { noun: identity.noun, log: `[${identity.name}]` })
    this.noun = identity.noun
  }

  protected accepts (message: unknown): message is FromNode {
    return isFromNode(message)
  }

  protected receive (message: FromNode): void {
    const { events } = this.deps
    switch (message.type) {
      case 'listening': events.listening(); break
      case 'dns': events.dns?.(message.reading); break
      case 'peers': events.peers(message.count); break
      case 'ready': events.ready(message.peers); break
      case 'route-ask': events.routeAsk?.(message.id); break
      case 'way-ask': events.wayAsk?.(message.id, message.host, message.port); break
      case 'no-peer-reached': events.noPeerReached?.(); break
      case 'sign-in-ask': events.signInAsk?.(message.id, message.ask); break
      case 'proxy-sign-in': events.proxySignIn?.(message.unsupported === true); break
      case 'failed':
        // A node that cannot run would otherwise live on, doing nothing.
        events.failed?.(message.stage)
        this.fail(`the ${this.noun} could not run (${message.stage}): ${message.message}`, !UNRECOVERABLE.has(message.stage))
        break
    }
  }
}
