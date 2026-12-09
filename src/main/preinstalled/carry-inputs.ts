// What an earlier version kept for a service that now runs as a package, in the shape the packages' door takes it: the person's earlier settings, whether this is a private session,
// the log line and the report note a carry that did not finish says, and the rows to read and turn off. It also holds the one hook through which a step runs each time a pass that adds
// the packets ends (`afterPreinstallPass`), so a carry that finds a packet's rows not there yet is tried again when they arrive. The address of a server the person's earlier settings name may hold a key: `note`
// puts it in the log and report scrub (`../diagnostics/secret-scrub.ts`).
import type { CarryInputs } from '../../packages/preinstalled.js'
import { setState } from '../../integrations/registry-edit.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { noteSecret } from '../diagnostics/secret-scrub.js'
import type { SubsystemContext } from '../registry.js'

export function carryInputsOf (ctx: Pick<SubsystemContext, 'privateSession' | 'integrations'>, settings: CarryInputs['settings']): CarryInputs {
  return {
    isPrivate: ctx.privateSession,
    settings,
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: 'settings-carry', code: why, summary: 'The earlier settings were not all carried into the package that now holds them' }) },
    note: noteSecret,
    rows: () => ctx.integrations?.entries() ?? [],
    switchOff: (row) => ctx.integrations?.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off')).ok === true
  }
}

const afterPass = new Set<() => void>()

/** Runs `step` each time a pass that adds the packets ends, whether it ended within the start's wait or after it. Returns the removal. */
export function afterPreinstallPass (step: () => void): () => void {
  afterPass.add(step)
  return () => { afterPass.delete(step) }
}

/** Told by the install subsystem when a pass that adds the packets ends (the first, and each round that tries again). A step that fails is logged and never stops the others or the pass. */
export function preinstallPassEnded (): void {
  for (const step of [...afterPass]) {
    try {
      step()
    } catch (error) {
      console.error('[preinstalled] a step after a pass failed:', error)
    }
  }
}

/** `step`, registered to run after each pass that ends: how the boot's carry is both called once the settings are read and repeated as the passes end. */
export function alsoAfterEachPass (step: () => void): () => void {
  afterPass.add(step)
  return step
}

/** Takes every step away; for a test. */
export function clearAfterPassSteps (): void {
  afterPass.clear()
}
