// What each integration about to be added or updated proves before the person is asked: its provider answers, its module is the
// declared file, its vectors pass. The first refusal ends the run.
import type { ConformanceReport } from '../../standards/conformance.js'
import type { StandardModule } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { transportOf } from './account-checks.js'
import { isCarriedByBuild } from './carried-checks.js'
import type { CarriedByBuild } from './carried-checks.js'
import { checkComponent } from './component-checks.js'
import { withSiteStandards } from './conformance-at-install.js'
import { programRefusals } from './reach-checks.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import type { ClaimedContract } from '../../wallet/eth/name-call-check.js'
import { templateOfPin } from '../../wallet/address-list.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { InstallPlan, PlanItem } from './install-plan.js'
import type { FetchedBundle, IntegrationBundles, PinResult } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { checkItem } from './item-checks.js'
import { checkLibrary } from './library-items.js'
import type { NodeHosting } from './node-hosting.js'
import type { ProviderCheckDeps } from './provider-checks.js'
import { gatewayClaimsOf, gatewayRefusalOf, installedGatewayClaims, installedNamespaceClaims, namespaceClaimsOf } from './gateway-claims.js'
import { linkGatewayRefusalOf } from './link-gateway-refusal.js'
import { claimsOf, installedClaims } from './name-call-claims.js'
import { accountTransportKind } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'
import type { StandardsRead } from './planned-uses.js'

export interface CheckDeps {
  readonly bundles: Pick<IntegrationBundles, 'readFetched' | 'hasFetched' | 'readFile'>
  readonly standards: StandardsRead
  readonly provider: ProviderCheckDeps
  readonly decoders?: ConformanceDeps['decoders']
  readonly invokeFor?: ConformanceDeps['invokeFor']
  /** The tests of one declaration beyond its code's own: those of the schemes a protocol serves that Orivon defines. Absent, a code is held to its module's vectors alone. */
  readonly extraConformance?: ConformanceDeps['extraConformance']
  /** Starts the host of a page integration for its tests. Absent, a page integration cannot be tested and is refused. */
  readonly nodes?: NodeHosting | undefined
  /** Reads the contracts a name resolver declares through the person's node; absent, they are installed unchecked. See `ConformanceDeps.chain`. */
  readonly chain?: ConformanceDeps['chain']
  /** See `ConformanceDeps.onePath`. */
  readonly onePath?: ConformanceDeps['onePath']
  /** The installed integrations, whose declared contracts a new declaration may not repeat and whose Address lists it may not collide with. */
  readonly integrations?: Pick<IntegrationsService, 'entries' | 'grants'>
  /** The declarations the build carries, which start no test host (`ConformanceDeps.carried`). Given only to the pre-install's runner; absent, every declaration is checked as a person's install checks it. */
  readonly carriedByBuild?: CarriedByBuild | undefined
}

/** The pin a page integration's tests need before anything is written: its host serves the bundle from the integrations' store. */
export interface CheckPin {
  readonly ensure: () => Promise<PinResult>
  /** The hash pinned, once it is. */
  readonly hash: () => string | undefined
}

/**
 * The Address lists the wallet offers already: the installed rows that are on, each as the template its install pinned, except the rows an item of this run replaces. A new list is held
 * to these (`ConformanceDeps.offeredLists`); the lists of one run are held to each other when the wallet offers them, in the registry's order.
 */
export function offeredListsOf (integrations: CheckDeps['integrations'], replaced: ReadonlySet<string>): NonNullable<ConformanceDeps['offeredLists']> {
  return (code) => (integrations?.entries() ?? []).flatMap((row: IntegrationEntry) => {
    const template = row.builtIn || row.type !== 'address-list' || row.key !== code || row.state !== 'on' || replaced.has(row.id) || row.principal === undefined
      ? undefined
      : templateOfPin(integrations?.grants.get(row.principal)?.listPins?.[code] ?? '')
    return template === undefined ? [] : [{ label: row.name, pathTemplate: template }]
  })
}

export interface Checked {
  readonly modules: ReadonlyMap<string, StandardModule>
  readonly reports: ReadonlyMap<string, ConformanceReport>
  /** The descriptions an Address list gave of each code, by item. */
  readonly lists: ReadonlyMap<string, Readonly<Record<string, string>>>
}

/**
 * What each item proves before the person is asked: its provider answers, its module is the declared file, its vectors pass. The
 * first refusal ends the run. The standards of the site come first, so a node of the site is tested against the code the site
 * defines in the same step, in the host and for the vectors alike. Every host a check starts runs under the test principal of its origin and id, whether the integration is installed yet or not, so a check never shares
 * a principal with the site's own copy of the integration or with the installed one.
 */
export async function checkAll (deps: CheckDeps, plan: Pick<InstallPlan, 'origin'>, items: readonly PlanItem[], bundle: FetchedBundle | undefined, pin?: CheckPin): Promise<Checked | { readonly refusal: RunRefusal }> {
  const { nodes } = deps
  let nodeView: StandardRegistryView = deps.standards.view
  const conformance: ConformanceDeps = {
    files: {
      origin: plan.origin,
      // Pinning for a node's tests moves the staged files into the store, so a later item reads its file from the pin.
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
    extraConformance: deps.extraConformance,
    chain: deps.chain,
    onePath: deps.onePath,
    offeredLists: offeredListsOf(deps.integrations, new Set(items.map((item) => item.id))),
    startNode: nodes === undefined ? undefined : async (declaration, networks) => {
      if (pin === undefined) return { ok: false, reason: 'the site\'s files were not downloaded' }
      const pinned = await pin.ensure()
      return pinned.ok ? await nodes.start({ origin: plan.origin, declaration, bundleHash: pinned.bundleHash, registry: nodeView, libraries: items.map((item) => item.declaration).filter((item) => item.type === 'library'), networks }) : { ok: false, reason: pinned.reason }
    }
  }
  const modules = new Map<string, StandardModule>()
  const reports = new Map<string, ConformanceReport>()
  const lists = new Map<string, Readonly<Record<string, string>>>()
  // What is installed claims its contracts, except what this run replaces; each item then claims its own for the ones checked after it.
  const claims: ClaimedContract[] = [...installedClaims(deps.integrations?.entries() ?? [], new Set(items.map((item) => item.id)))]
  // The same for the hosts a resolver lists as gateways: the browser's own and the installed ones' are claimed, then each item's for the ones checked after it.
  const gatewayClaims = [...installedGatewayClaims(deps.integrations?.entries() ?? [], new Set(items.map((item) => item.id)))]
  // A protocol's link hosts are held against every resolver this run adds as well as the installed ones, whatever its place among the items, so the order a manifest lists them in never changes the answer.
  const linkHosts = [...gatewayClaims, ...items.flatMap((item) => gatewayClaimsOf(item.declaration))]
  const linkNamespaces = [...installedNamespaceClaims(deps.integrations?.entries() ?? [], new Set(items.map((item) => item.id))), ...items.flatMap((item) => namespaceClaimsOf(item.declaration))]
  const standardsFirst = [...items.filter((item) => item.declaration.type === 'standard'), ...items.filter((item) => item.declaration.type !== 'standard')]
  for (const item of standardsFirst) {
    const refused = await checkComponent(item.declaration, conformance.files) ?? await checkLibrary(item.declaration, conformance.files)
    if (refused !== undefined) return { refusal: refused }
    const transport = transportOf(item.declaration)
    const defined = transport === undefined ? undefined : [...modules.values()].find((module) => module.code === transport)
    if (transport !== undefined && defined !== undefined && defined.kind !== 'network-node') return { refusal: accountTransportKind(transport) }
    // A protocol's link hosts claim nothing and are held against the resolvers' and the browser's alone, so they are never pushed to the claims.
    const gatewayRefused = gatewayRefusalOf(item.declaration, gatewayClaims) ?? linkGatewayRefusalOf(item.declaration, linkHosts, linkNamespaces)
    if (gatewayRefused !== undefined) return { refusal: gatewayRefused }
    gatewayClaims.push(...gatewayClaimsOf(item.declaration))
    const carried = isCarriedByBuild(deps.carriedByBuild, plan.origin, item.declaration.id)
    const checked = await checkItem(item.declaration, { provider: deps.provider, conformance: { ...conformance, claims: [...claims], ...(item.declaration.type === 'network-node' ? { registry: nodeView } : {}), ...(carried ? { carried } : {}) } })
    if (!checked.ok) return { refusal: checked.refusal }
    // Standards come first, so the site's own codes are held by now: a program is for an AI model's code and no other.
    const programRefused = programRefusals(item.declaration, nodeView, true)[0]
    if (programRefused !== undefined) return { refusal: { code: 'not-a-model', words: programRefused.refusal.words } }
    claims.push(...claimsOf(item.declaration))
    if (checked.module !== undefined) {
      modules.set(item.id, checked.module)
      nodeView = withSiteStandards(deps.standards.view, modules.values(), plan.origin)
    }
    if (checked.conformance !== undefined) reports.set(item.id, checked.conformance)
    if (checked.lists !== undefined) lists.set(item.id, checked.lists)
  }
  return { modules, reports, lists }
}
