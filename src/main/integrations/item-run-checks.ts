// What each integration about to be added or updated proves before the person is asked: its provider answers, its module is the
// declared file, its vectors pass. The first refusal ends the run.
import type { ConformanceReport } from '../../standards/conformance.js'
import type { StandardModule } from '../../standards/module-format.js'
import { checkComponent } from './component-checks.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import type { InstallPlan, PlanItem } from './install-plan.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'
import { REACH_CLASS_BY_TYPE } from './reach-tables.js'
import { checkItem } from './item-checks.js'
import type { ProviderCheckDeps } from './provider-checks.js'
import type { RunRefusal } from './run-refusals.js'
import type { StandardsRead } from './planned-uses.js'

export interface CheckDeps {
  readonly bundles: Pick<IntegrationBundles, 'readFetched'>
  readonly standards: StandardsRead
  readonly provider: ProviderCheckDeps
  readonly decoders?: ConformanceDeps['decoders']
  readonly invokeFor?: ConformanceDeps['invokeFor']
}

export interface Checked {
  readonly modules: ReadonlyMap<string, StandardModule>
  readonly reports: ReadonlyMap<string, ConformanceReport>
}

export async function checkAll (deps: CheckDeps, plan: Pick<InstallPlan, 'origin'>, items: readonly PlanItem[], bundle: FetchedBundle | undefined): Promise<Checked | { readonly refusal: RunRefusal }> {
  const conformance: ConformanceDeps = {
    files: { origin: plan.origin, read: async (path, maxBytes) => bundle === undefined ? undefined : await deps.bundles.readFetched(bundle, path, maxBytes) },
    decoders: deps.decoders,
    registry: deps.standards.view,
    invokeFor: deps.invokeFor
  }
  const modules = new Map<string, StandardModule>()
  const reports = new Map<string, ConformanceReport>()
  for (const item of items) {
    const refused = await checkComponent(item.declaration, conformance.files, REACH_CLASS_BY_TYPE[item.declaration.type] === 'egress')
    if (refused !== undefined) return { refusal: refused }
    const checked = await checkItem(item.declaration, { provider: deps.provider, conformance })
    if (!checked.ok) return { refusal: checked.refusal }
    if (checked.module !== undefined) modules.set(item.id, checked.module)
    if (checked.conformance !== undefined) reports.set(item.id, checked.conformance)
  }
  return { modules, reports }
}
