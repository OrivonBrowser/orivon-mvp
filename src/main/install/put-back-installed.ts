// What a start puts back of the integrations the person installed, in this order: each site's files are settled, the standards they define go back
// into the live registry, each integration is held to the rules of this version, and each principal is registered with the broker, which brings its
// grants back. It runs beside the first window (`integration-install-subsystem.ts`, which holds back what must not run before it ends); what reads any
// of it sooner finds it missing, not refused, and is read or made again once it is there. No Electron.
import type { Broker } from '../../broker/broker-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationBundles } from '../integrations/integration-bundles.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { registerInstalledPrincipals } from '../integrations/principal-manifest.js'
import { restoreInstalledStandards } from '../integrations/restore-standards.js'
import { recheckInstalledRules, recheckWhenStandardsChange } from '../integrations/rules-at-start.js'
import type { StandardsRead } from '../integrations/planned-uses.js'
import type { LiveRegistry } from '../standards/live-registry.js'

/** How many sites' files are settled at once: each is a few reads, renames and folder listings in a folder of its own. */
export const SETTLE_AT_ONCE = 8

export interface PutBackDeps {
  readonly integrations: IntegrationsService
  readonly bundles: Pick<IntegrationBundles, 'settle' | 'readFile'>
  readonly standards: StandardsRead & { readonly registry: LiveRegistry }
  readonly broker: Pick<Broker, 'registerApp'> & { readonly use: Pick<BrokerUseMethods, 'revokePrincipal' | 'restorePrincipal' | 'grantedPrincipal'> }
  /** The hosts, absent when they did not start: then there is none to hold back or to end. */
  readonly hosts: () => { readonly refuseStarts: (principal: Principal, why: string) => void, readonly end: (principal: Principal) => Promise<void> } | undefined
  /** Where a line that names a site goes: a private session cuts the site out of it. */
  readonly say: (message: string) => void
}

/** The window is made and painted while this runs, so it gives the loop up between one site or principal and the next. */
const yieldToLoop = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** Test builds only: holds the putting back for `ORIVON_TEST_PUT_BACK_HOLD_MS`, so a spec looks at the browser before anything is restored. Nothing in an ordinary build. */
export async function putBackHeldForTest (env: Readonly<Record<string, string | undefined>> = process.env): Promise<void> {
  if (!SEAM_ENABLED) return
  const held = Number(env['ORIVON_TEST_PUT_BACK_HOLD_MS'])
  if (Number.isFinite(held) && held > 0) await new Promise<void>((resolve) => { setTimeout(resolve, held).unref() })
}

/** Runs `run` over `items`, no more than `width` at a time. */
async function eachAtMost<T> (width: number, items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) await run(items[next++] as T)
  }))
}

/** The sites that hold a grant, whose files a start settles. */
export const installedOrigins = (integrations: Pick<IntegrationsService, 'grants'>): string[] => [...new Set(integrations.grants.list().map((grant) => grant.origin))]

/** Rejects when a step other than one site's or one principal's own fails: what was to be put back is then not known to be, and no host may start. */
export async function putBackInstalled ({ integrations, bundles, standards, broker, hosts, say }: PutBackDeps): Promise<void> {
  const since = performance.now()
  const origins = installedOrigins(integrations)
  // An update cut short by a crash leaves the files of one version beside the records of another: the records win, before anything reads the files.
  // What no record names is removed later, after the start.
  await eachAtMost(SETTLE_AT_ONCE, origins, async (origin) => {
    await bundles.settle(origin, { prune: false }).catch((error: unknown) => { say(`[integrations] the files of ${origin} were not settled: ${String(error)}`) })
    await yieldToLoop()
  })
  const restored = await restoreInstalledStandards({ integrations, bundles, registry: standards.registry })
  // A rule this version holds that the one an integration was installed under did not takes the use away before its grants are restored: the reason goes to the log and a report, the row and its data stay.
  const rules = { integrations, standards: { view: standards.view, providers: standards.providers }, use: broker.use, refuseStarts: (principal: string, why: string) => { hosts()?.refuseStarts(principal as Principal, why) },
    // The host of an integration a group of which was not saved as taken, with its row on, or that could not be judged, is ended during the run; the hold of `refuseStarts` was taken first and keeps it from starting again.
    endHost: (principal: string) => { hosts()?.end(principal as Principal).catch((error: unknown) => { say(`[integrations] the host of ${principal} was not ended after a rule of this version was held to it: ${String(error)}`) }) } }
  const { notRegistered } = recheckInstalledRules(rules)
  // A standard installed or removed while Orivon runs changes what the rules read, so every integration is held to them again once the change settles.
  recheckWhenStandardsChange({ ...rules, notRegistered, onChange: (listener) => standards.registry.onChange(listener), whenFree: (run) => { standards.registry.whenFree(run) } })
  // Each installed principal is registered from the declaration its row holds, so its persisted grants come back here, bounded by that declaration, before anything runs.
  const principals = await registerInstalledPrincipals({ integrations, broker, skip: notRegistered, between: yieldToLoop })
  console.log(`[integrations] the installed integrations were put back in ${String(Math.round(performance.now() - since))} ms (${String(origins.length)} origins, ${String(restored.length)} standards, ${String(principals)} principals)`)
}
