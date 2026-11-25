// What a press on an installed AI agent, protocol or tunnel row does: the question each asks before it takes the place of the row in use,
// asked where the person pressed. Electron-free: the page that wires it hands over how a caller is asked.
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { InternalCaller } from '../pages/internal-ipc.js'
import type { EntryRef, IntegrationEntry } from '../../integrations/registry-model.js'
import { createAgentReplace } from './agent-replace.js'
import { createDefaultTunnel } from './default-tunnel.js'
import type { DefaultTunnelDeps } from './default-tunnel.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import { createProtocolReplace } from './protocol-replace.js'
import type { SystemApp } from './scheme-holder.js'

export interface ReplaceUsesDeps {
  readonly service: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession'>
  /** Why Orivon turned a row off, if it did. */
  readonly turnedOff: (entry: IntegrationEntry) => boolean
  /** Asks `spec` in the tab of `caller`, and answers what the person pressed. */
  readonly ask: (caller: InternalCaller, spec: QuestionSpec) => Promise<QuestionResult>
  /** The program the system hands a scheme's links to; absent, only an app the person chose, or the browser asking each time, counts as holding them. */
  readonly systemApp?: SystemApp
  /** The settings store's own `set` of `network.route.kind`, which a tunnel made the default is written through; absent, a press on a tunnel is `unavailable`. */
  readonly setDefaultTunnel?: DefaultTunnelDeps['setKind']
}

export interface ReplaceUses {
  readonly useAgent: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
  readonly useProtocol: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
  readonly useTunnel: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
}

export function createReplaceUses (deps: ReplaceUsesDeps): ReplaceUses {
  const agent = createAgentReplace(deps)
  const protocol = createProtocolReplace(deps)
  const { setDefaultTunnel } = deps
  const tunnel = setDefaultTunnel === undefined ? undefined : createDefaultTunnel({ ...deps, setKind: setDefaultTunnel })
  return {
    useAgent: async (ref, caller) => await agent.use(ref, async (spec) => await deps.ask(caller, spec)),
    useProtocol: async (ref, caller) => await protocol.use(ref, async (spec) => await deps.ask(caller, spec)),
    useTunnel: async (ref, caller) => tunnel === undefined ? { ok: false, reason: 'unavailable' } : await tunnel.use(ref, async (spec) => await deps.ask(caller, spec))
  }
}
