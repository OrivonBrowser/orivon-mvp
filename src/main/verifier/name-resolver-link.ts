// The one link between the verifier host and the installed name resolvers: the list the host is told of, the answerer of its calls, and
// what the subsystem hands each once the standards and the registry of integrations exist. Everything is read when used, so the order the
// subsystems start in does not matter.

import { entryUses } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { ToHost } from '../../protocols/verifier-host/protocol.js'
import type { StandardsService } from '../standards/standards-service.js'
import type { SupervisorEvents } from './host-supervisor.js'
import { createNameResolverService } from './name-resolvers.js'

export interface NameResolverLinkContext {
  readonly standards: () => StandardsService | undefined
  readonly integrations: () => readonly IntegrationEntry[]
  /** Reaches the host; says nothing when none runs. */
  readonly send: (message: ToHost) => void
}

let context: NameResolverLinkContext | undefined

const service = createNameResolverService({
  standardsOf: () => context?.standards(),
  reaches: (providerId) => (context?.integrations() ?? []).some((row) => row.principal === providerId && entryUses(row).length > 0),
  send: (message) => { context?.send(message) }
})

export const nameResolverLink = {
  /** The list a host started now is given. */
  entries: service.resolvers.entries,
  /** The registry changed: the host is told when its list is not the one it holds. */
  changed: service.resolvers.changed,
  /** The host process is gone: every call it asked is stopped. */
  hostGone: service.calls.hostGone,
  /** The names the list last given the host shows its resolvers under. */
  names: service.resolvers.names,
  attach: (next: NameResolverLinkContext): void => { context = next },
  events: {
    namesCall: (call) => { service.calls.answer(call) },
    namesCancel: (id) => { service.calls.cancel(id) },
    integrationNames: service.resolvers.names
  } satisfies Pick<SupervisorEvents, 'namesCall' | 'namesCancel' | 'integrationNames'>
}
