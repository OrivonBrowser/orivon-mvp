// The hosting an install's or an update's units run the checks through: the real `createNodeHosting` over a pool that only records, so a unit reads the principal each check was
// started under and every principal it ended. The vectors are answered by the caller, as the units' own fake nodes answer them.
import { vi } from 'vitest'
import type { Mock } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { LoaderStorage } from '../../../loader/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { ChannelHub } from '../../integration-host/channel-hub.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import type { HostSpec } from '../../integration-host/host-pool.js'
import type { HostProcessAdapter } from '../../integration-host/host-process.js'
import { createNodeHosting } from '../../integration-host/node-hosting.js'
import type { NodeHosting, NodeRegistry, NodeStart, StartedNode } from '../node-hosting.js'

/** What no code of a request's own registry is known to: the registry the hosting falls back to when a request names none, which an install's checks never leave out. */
const NO_CODES: NodeRegistry = { lookup: () => undefined, groupsFor: () => [], functionsFor: () => [], isCoreAnswered: () => false }

export interface RecordedHosting extends NodeHosting {
  readonly start: Mock<NodeHosting['start']>
  /** The spec of every host a check started, in order. */
  readonly specs: HostSpec[]
  /** Every principal the hosting ended, in order: the clearing before a start and the end of each check. */
  readonly ended: Principal[]
}

/** A hosting that answers the vectors of each node with `invokeFor`, and starts, clears and ends its hosts through a pool that records them. */
export function recordedHosting (invokeFor: (request: NodeStart, code: string) => ConformanceInvoke): RecordedHosting {
  const specs: HostSpec[] = []
  const ended: Principal[] = []
  const hub: Pick<ChannelHub, 'channelFor' | 'expecting'> = { expecting: () => () => {}, channelFor: async () => ({}) as IntegrationChannel }
  const real = createNodeHosting({
    host: () => ({
      startUnderTest: async (spec) => { specs.push(spec); return { ok: true as const, adapter: {} as HostProcessAdapter } },
      end: async (who) => { ended.push(who) }
    }),
    hub: () => hub,
    storage: () => ({}) as unknown as LoaderStorage,
    registry: NO_CODES
  })
  const start = vi.fn<NodeHosting['start']>(async (request): Promise<StartedNode> => {
    const started = await real.start(request)
    return started.ok ? { ok: true, invokeFor: (code) => invokeFor(request, code), end: started.end } : started
  })
  return { start, specs, ended }
}
