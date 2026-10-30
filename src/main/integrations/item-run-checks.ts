// What each integration about to be added or updated proves before the person is asked: its provider answers, its module is the
// declared file, its vectors pass. The first refusal ends the run.
import type { ConformanceReport } from '../../standards/conformance.js'
import type { StandardModule } from '../../standards/module-format.js'
import { checkComponent } from './component-checks.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import type { InstallPlan, PlanItem } from './install-plan.js'
import type { FetchedBundle, IntegrationBundles, PinResult } from './integration-bundles.js'
import { checkItem } from './item-checks.js'
import { checkLibrary } from './library-items.js'
import type { NodeHosting } from './node-hosting.js'
import type { ProviderCheckDeps } from './provider-checks.js'
import { REACH_CLASS_BY_TYPE } from './reach-tables.js'
import type { RunRefusal } from './run-refusals.js'
import type { StandardsRead } from './planned-uses.js'

export interface CheckDeps {
  readonly bundles: Pick<IntegrationBundles, 'readFetched' | 'hasFetched' | 'readFile'>
  readonly standards: StandardsRead
  readonly provider: ProviderCheckDeps
  readonly decoders?: ConformanceDeps['decoders']
  readonly invokeFor?: ConformanceDeps['invokeFor']
  /** Starts the host of a page integration for its tests. Absent, a page integration cannot be tested and is refused. */
  readonly nodes?: NodeHosting | undefined
}

/** The pin a page integration's tests need before anything is written: its host serves the bundle from the integrations' store. */
export interface CheckPin {
  readonly ensure: () => Promise<PinResult>
  /** The hash pinned, once it is. */
  readonly hash: () => string | undefined
}

export interface Checked {
  readonly modules: ReadonlyMap<string, StandardModule>
  readonly reports: ReadonlyMap<string, ConformanceReport>
}

export async function checkAll (deps: CheckDeps, plan: Pick<InstallPlan, 'origin'>, items: readonly PlanItem[], bundle: FetchedBundle | undefined, pin?: CheckPin): Promise<Checked | { readonly refusal: RunRefusal }> {
  const { nodes } = deps
  const conformance: ConformanceDeps = {
    files: {
      origin: plan.origin,
      // Pinning for a page node's tests moves the staged files into the store, so a later item reads its file from the pin.
      read: async (path, maxBytes) => {
        if (bundle === undefined) return undefined
        const staged = await deps.bundles.readFetched(bundle, path, maxBytes)
        if (staged !== undefined || pin?.hash() === undefined || !deps.bundles.hasFetched(bundle, path)) return staged
        const pinned = await deps.bundles.readFile(plan.origin, path)
        return pinned === undefined || pinned.byteLength > maxBytes ? undefined : pinned
      }
    },
    decoders: deps.decoders,
    registry: deps.standards.view,
    invokeFor: deps.invokeFor,
    startNode: nodes === undefined ? undefined : async (declaration) => {
      if (pin === undefined) return { ok: false, reason: 'the site\'s files were not downloaded' }
      const pinned = await pin.ensure()
      return pinned.ok ? await nodes.start({ origin: plan.origin, declaration, bundleHash: pinned.bundleHash }) : { ok: false, reason: pinned.reason }
    }
  }
  const modules = new Map<string, StandardModule>()
  const reports = new Map<string, ConformanceReport>()
  for (const item of items) {
    const refused = await checkComponent(item.declaration, conformance.files, REACH_CLASS_BY_TYPE[item.declaration.type] === 'egress') ?? await checkLibrary(item.declaration, conformance.files)
    if (refused !== undefined) return { refusal: refused }
    const checked = await checkItem(item.declaration, { provider: deps.provider, conformance })
    if (!checked.ok) return { refusal: checked.refusal }
    if (checked.module !== undefined) modules.set(item.id, checked.module)
    if (checked.conformance !== undefined) reports.set(item.id, checked.conformance)
  }
  return { modules, reports }
}
