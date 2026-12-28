// What an earlier version kept for a service that now runs as a package, in the shape the packages' door takes it: the person's earlier settings, whether this is a private session,
// the log line and the report note a carry that did not finish says, the rows to read, turn off and retire, and the folder, vault and broker a move of kept secrets needs. It also holds the one hook through which a step runs each time a pass that adds
// the packets ends (`afterPreinstallPass`), so a carry that finds a packet's rows not there yet is tried again when they arrive. The address of a server the person's earlier settings name may hold a key: `note`
// puts it in the log and report scrub (`../diagnostics/secret-scrub.ts`).
import type { CarryInputs } from '../../packages/preinstalled.js'
import { setState } from '../../integrations/registry-edit.js'
import type { CredentialVault } from '../keyring/credential-vault.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { noteSecret } from '../diagnostics/secret-scrub.js'
import type { SubsystemContext } from '../registry.js'

export function carryInputsOf (ctx: Pick<SubsystemContext, 'privateSession' | 'integrations' | 'broker'> & { readonly app: { getPath: (name: 'userData') => string } }, vault: CredentialVault, settings: CarryInputs['settings']): CarryInputs {
  return {
    isPrivate: ctx.privateSession,
    settings,
    folder: ctx.app.getPath('userData'),
    broker: () => ctx.broker,
    registry: () => ctx.integrations,
    vault: () => vault,
    retireRows: (ids, replacement) => { retireRows(ctx.integrations, ids, replacement) },
    chosen: (ids) => chosenIn(ctx.integrations, ids),
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: 'settings-carry', code: why, summary: 'The earlier settings were not all carried into the package that now holds them' }) },
    note: noteSecret,
    rows: () => ctx.integrations?.entries() ?? [],
    switchOff: (row) => ctx.integrations?.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off')).ok === true
  }
}

/** The integrations that let one of the rows `ids` alone answer them, each by the name the person reads, with the row. */
function chosenIn (integrations: SubsystemContext['integrations'], ids: readonly string[]): Array<{ readonly asker: string, readonly row: string }> {
  if (integrations === undefined) return []
  const entries = integrations.entries()
  return integrations.grants.list().flatMap((grant) => [...new Set(Object.values(grant.providerOverrides))].filter((row) => ids.includes(row))
    .map((row) => ({ asker: entries.find((entry) => entry.principal === grant.principal)?.name ?? 'An integration', row })))
}

/** Drops the rows of `ids`, after each grant that chose one of them to answer a code now chooses `replacement`. Throws while the registry cannot do it, so the caller tries again. */
function retireRows (integrations: SubsystemContext['integrations'], ids: readonly string[], replacement: string): void {
  if (integrations === undefined) throw new Error('the registry of integrations has not started')
  const gone = new Set(ids)
  for (const grant of integrations.grants.list()) {
    const overrides = Object.entries(grant.providerOverrides)
    if (!overrides.some(([, id]) => gone.has(id))) continue
    integrations.grants.put({ ...grant, providerOverrides: Object.fromEntries(overrides.map(([code, id]) => [code, gone.has(id) ? replacement : id])) })
  }
  integrations.retireBuiltIns(ids)
}

const afterPass = new Set<() => void>()

/** Runs `step` each time a pass that adds the packets ends, the first and each round that tries again. Returns the removal. */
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
