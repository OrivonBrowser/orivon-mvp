// What Make default does on a tunnel of the whole browser. The default tunnel is `network.route.kind`, the setting Settings > Tunnels sets, so the press
// writes it through the settings store, the function Settings itself calls, and the page shows the default tunnel as the setting holds it. The value is
// the tunnel's key. An installed tunnel is also switched on if it was off, and it is asked about first in the words Settings uses, since the default
// tunnel carries what Orivon sends for itself. A press on a built-in row writes the setting and nothing else.
import { setState } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE, findEntry } from '../../integrations/registry-model.js'
import type { EntryRef, IntegrationEntry } from '../../integrations/registry-model.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { tunnelKeyOf } from '../route/tunnel-keys.js'
import type { TunnelKind } from '../route/route-state.js'
import { kindOfTunnelId } from './builtins/tunnels.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'

const CANCEL = 0
const USE = 1

export type DefaultTunnelKind = TunnelKind

export interface DefaultTunnelDeps {
  readonly service: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession'>
  /** Why Orivon turned a row off, if it did. */
  readonly turnedOff: (entry: IntegrationEntry) => boolean
  /** The settings store's own `set` of `network.route.kind`: the one writer of the default tunnel. */
  readonly setKind: (kind: DefaultTunnelKind) => { readonly ok: boolean, readonly reason?: string }
}

/** The question Settings asks before an installed tunnel is the default tunnel: what Orivon's own requests then depend on. The same words as `ownRequestsWords` in the Settings page, held equal by a test. */
export const ownRequestsWords = (name: string): string =>
  `While all of Orivon's traffic goes through the default tunnel, Orivon's own requests depend on ${name}: the check for a new version of Orivon and the list that can switch integrations off go through it, and when it cannot carry them they fail, with no other tunnel and no direct connection to fall back to. A tunnel can hold back its own switch-off.`

export const useTunnelQuestion = (name: string): QuestionSpec => ({
  kind: 'consent',
  title: `Use ${name} as the default tunnel?`,
  message: ownRequestsWords(name),
  buttons: ['Cancel', `Use ${name}`],
  cancelId: CANCEL,
  focus: CANCEL
})

/** What a private window says of its default tunnel, as Settings does (`HELD_LINE`, held equal by a test): it is held to one tunnel, so no press changes it. */
export const HELD_WORDS = 'This private window always goes through one tunnel, so this is fixed here.'

export function createDefaultTunnel (deps: DefaultTunnelDeps): { readonly use: (ref: EntryRef, ask: (spec: QuestionSpec) => Promise<QuestionResult>) => Promise<DomainReply> } {
  const held: DomainReply = { ok: false, reason: 'failed', detail: HELD_WORDS }
  const written = (result: ReturnType<DefaultTunnelDeps['setKind']>): DomainReply =>
    result.ok ? { ok: true } : result.reason === 'locked' ? held : { ok: false, reason: 'failed' }

  return {
    async use (ref, ask) {
      const row = findEntry(deps.service.entries(), ref)
      if (row === undefined || row.type !== 'tunnel' || row.key !== BROWSER_SCOPE) return { ok: false, reason: 'unknown-entry' }
      if (deps.turnedOff(row)) return { ok: false, reason: 'turned-off' }
      if (deps.service.privateSession) return held
      const builtIn = kindOfTunnelId(row.id)
      if (builtIn !== undefined) return written(deps.setKind(builtIn))
      // Refused before the question: the answer to a change that cannot be made would be given for nothing.
      const dry = setState(deps.service.entries(), ref, 'on')
      if (!dry.ok || row.principal === undefined) return { ok: false, reason: dry.ok ? 'unknown-entry' : dry.reason }
      const answer = await ask(useTunnelQuestion(row.name))
      if (answer.clicked !== true || answer.response !== USE) return { ok: false, reason: 'declined', detail: `${row.name} is not the default tunnel: you did not choose it.` }
      const changed = deps.service.change((entries) => setState(entries, ref, 'on'))
      return changed.ok ? written(deps.setKind(tunnelKeyOf(row.principal))) : { ok: false, reason: changed.reason }
    }
  }
}
