// What an earlier version kept for a service that now runs as a package, in the shape the packages' door takes it: the person's earlier settings, whether this is a private session,
// the log line and the report note a carry that did not finish says, and the rows to read and turn off.
import type { CarryInputs } from '../../packages/preinstalled.js'
import { setState } from '../../integrations/registry-edit.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { SubsystemContext } from '../registry.js'

export function carryInputsOf (ctx: Pick<SubsystemContext, 'privateSession' | 'integrations'>, settings: CarryInputs['settings']): CarryInputs {
  return {
    isPrivate: ctx.privateSession,
    settings,
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: 'settings-carry', code: why, summary: 'The earlier settings were not all carried into the package that now holds them' }) },
    rows: () => ctx.integrations?.entries() ?? [],
    switchOff: (row) => ctx.integrations?.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off')).ok === true
  }
}
