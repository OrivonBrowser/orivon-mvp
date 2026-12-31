// Wires the pre-install to the browser: for each listed packet or site, an install runner made of the install's own parts with seven things changed.
// The manifest and the files come from the site's snapshot and not the network; the question is answered as it is drawn, and an answer that would give keys, addresses or payments is kept only for the build's own wallet (`build-answer.ts`); the publisher
// recorded is the one the build read; a package's protocol rows serve their schemes whatever program the system hands the links to (`addedByBuild`);
// the question's rating of a node (`connectionOf`) is left out, since the question is never shown; and, only where the caller asks (`testHosts`), a package the build
// carries starts no test host: its files are held to the hash the build embedded, and the build's tests run the vectors (`carriedByBuild`, `../integrations/carried-checks.ts`).
// Every site the build adds is scored as an install scores it, and a carried extension keeps the judgement that score gives it.
// Every other check the runner makes is the one a person's install meets, and the icon the question shows is read from
// the files being added, as an Add reads it. The runner and its parts are handed
// in here and never to the install request, so no page, no IPC message and no test hook can ask for this path.
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import { landOwnClaims } from '../../integrations/claim-order.js'
import type { IsOwn } from '../../integrations/claim-order.js'
import { placeAhead } from '../../integrations/place-ahead.js'
import { setState, takeKeyUnlessChosen } from '../../integrations/registry-edit.js'
import { BACKGROUND_GRANT_ID } from '../../standards/risk-table.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { originOf } from '../integrations/install-entry-points.js'
import { ownRowsOf } from '../integrations/listed-origins.js'
import type { SiteExtensions } from '../integrations/carried-extensions.js'
import { withoutKeys } from '../integrations/build-answer.js'
import { cameWithBuildOf } from '../integrations/carried-checks.js'
import { addedByBuildOf } from '../integrations/preinstalled-adds.js'
import { createInstallRunner } from '../integrations/install-runner.js'
import { createIntegrationUpdates } from '../integrations/integration-updates.js'
import type { UpdateExtras } from '../integrations/integration-updates.js'
import { compareVersions } from '../../broker/policy/version-order.js'
import type { InstallRunDeps } from '../integrations/install-runner.js'
import type { Turns } from '../integrations/turns.js'
import { answerAsDrawn } from './as-drawn.js'
import { moveCarriedCopies } from './carried-move.js'
import type { MoveExtras } from './carried-move.js'
import { landClaimsOnce } from './claims-landed.js'
import type { Holds } from './holds.js'
import type { ListedSite } from './listed.js'
import { sleep } from './launch.js'
import type { QuitNotice } from './launch.js'
import { overFiles } from './over-files.js'
import { manifestOf } from '../shipped-bundle/listed-files.js'
import { createPreinstallRecord } from './record.js'
import { createPreinstaller, isPassingOutcome } from './run.js'
import type { PreinstallResult, Preinstaller } from './run.js'
import type { PreinstalledSite } from './sites.js'

export interface StartPreinstallsDeps {
  /** The install's own deps. The parts a person's install uses and a first start must not (replace offers, the AI agents switch, updates, the rating of a node) are left out here; the extensions a site carries are added as a first start adds them. */
  readonly install: InstallRunDeps
  /** The turns the install and the removals share, so a pre-install never overlaps either. */
  readonly turns: Turns
  readonly userData: string
  readonly privateSession: boolean
  /** Whether the extensions a packet or a site carries are added too (`PreinstallDeps.withExtensions`): they follow the default profile's seeds, which `../default-profile/` reads. Absent, they are added. */
  readonly withExtensions?: boolean
  /** The packets or the sites to add, from `listedSites`, in the order they are added. */
  readonly sites: readonly ListedSite[]
  /** The origins of the packages the build carries: the protocol rows this pre-install adds from one of them, for the schemes its checked manifest declares, serve those schemes whatever program the system hands the links to. A vendored site is none of them. Absent, no row is the build's. */
  readonly packageOrigins?: ReadonlySet<string>
  /** Absent, every package is held to every check a person's install makes, test hosts included. `not-for-carried`: a package the build carries starts no test host (`carriedByBuild`). Only the two starts of the install subsystem ask for it (the first pass of a start and its background rounds); a person's Try again never does. */
  readonly testHosts?: 'not-for-carried'
  /** The quit's notice (`launch.ts`): a try under way is ended by it and nothing is begun after it. */
  readonly quit?: QuitNotice
  /** Whether a site given up is tried again at each start (`PreinstallDeps.retriedAtStart`). */
  readonly retriedAtStart?: (origin: string) => Promise<boolean>
  /** Takes every site of a pass for the length of the pass (`PreinstallDeps.holds`), so the person's Try again waits for it. */
  readonly holds?: Holds
  /** What an update is made of, for the rows a packet's later id is added beside (`PreinstallDeps.bringToBuild`). Absent, they are left as they are. */
  readonly updateExtras?: UpdateExtras
  /** Given, the copies the profile holds of these sites are moved to this build's before anything is added (`carried-move.ts`). */
  readonly moves?: MoveExtras
}

/** The integrations `site` lists by id, as the manifest of its checked `files` declares them: what the browser ships of the package, never what the network holds now. */
function declaredBy (site: PreinstalledSite, files: ReadonlyMap<string, Uint8Array>): readonly Integration[] {
  const read = manifestOf(files)
  return read.ok ? (read.manifest.integrations ?? []).filter((declaration) => site.ids.includes(declaration.id)) : []
}

/** The origins the build's own sites are added from: what says a row came with the build. A site whose address is not one a site can have is left out, as the pre-install leaves it out. */
function ownOriginsOf (sites: readonly ListedSite[]): ReadonlySet<string> {
  const origins = new Set<string>()
  for (const listed of sites) {
    try {
      origins.add(originOf(listed.site))
    } catch {
      continue
    }
  }
  return origins
}

/** Whether a row is the browser's own: a built-in, a row of a package the build's list pairs with its origin, or a row of a site the build lists (one that carries no package name has no pair to say so). */
function ownOf (deps: StartPreinstallsDeps): IsOwn {
  const origins = ownOriginsOf(deps.sites)
  const listed = ownRowsOf(deps.install.packageNames)
  return (entry) => listed(entry) || (entry.origin !== undefined && origins.has(entry.origin))
}

/** The pre-installer of `deps.sites`, over a record read afresh from the profile's file. */
function preinstallerOf (deps: StartPreinstallsDeps): Preinstaller {
  // The question's rating of a node is read for a question that a first start never shows, and waits for a provider's answer.
  const { updates: _updates, replaceOffer: _replaceOffer, agentSwitch: _agentSwitch, connectionOf: _connectionOf, siteExtensions, ...base } = deps.install
  // An extension a packet carries is added without a question and pinned, and one the browser carried unpacked under the package the build pairs with the packet's site is taken over by it.
  const carried: SiteExtensions | undefined = siteExtensions === undefined
    ? undefined
    : { ...siteExtensions, install: async (file, caller) => await siteExtensions.install({ ...file, preinstall: { holds: base.packageNames.paired } }, caller) }
  const own = ownOf(deps)
  // Only a site read from the build's own packet store is vouched for, and only the origins of the packages it carries are asked.
  const vouched = new Set(deps.sites.filter((listed) => listed.fromBuild === true).map((listed) => listed.site))
  const carriedBy = (site: PreinstalledSite, origin: string): boolean => deps.testHosts === 'not-for-carried' && deps.packageOrigins?.has(origin) === true && vouched.has(site)
  const heldGrants = (origin: string): ReadonlyArray<{ readonly version?: string }> => base.integrations.grants.list().filter((grant) => grant.origin === origin)
  /** The update a reload makes, from the packet's files: declarations as accepted move over other files, and one that would ask anything moves nothing, since the question is never shown. */
  const bringToBuild = async (site: PreinstalledSite, origin: string, files: ReadonlyMap<string, Uint8Array>): Promise<'ready' | 'newer'> => {
    const read = manifestOf(files)
    if (read.ok && heldGrants(origin).some((grant) => grant.version !== undefined && (compareVersions(grant.version, read.manifest.version) ?? 0) > 0)) return 'newer'
    if (deps.updateExtras === undefined || heldGrants(origin).length === 0) return 'ready'
    const updates = createIntegrationUpdates({
      ...base,
      ...overFiles(base, deps.userData, origin, files, deps.packageOrigins?.has(origin) === true),
      ...deps.updateExtras,
      ask: async (_caller, spec) => answerAsDrawn(spec),
      publisher: async () => ({ ok: true, publisher: site.publisher }),
      paused: () => false
    }, deps.turns)
    await updates.reload(origin)
    return 'ready'
  }
  return createPreinstaller({
    holdsRows: (origin) => base.integrations.entries().some((row) => !row.builtIn && row.origin === origin),
    bringToBuild,
    sites: deps.sites,
    record: createPreinstallRecord({ userData: deps.privateSession ? undefined : deps.userData, log: (message) => { console.warn(message) } }),
    privateSession: deps.privateSession,
    ...(deps.quit === undefined ? {} : { quit: deps.quit }),
    ...(deps.retriedAtStart === undefined ? {} : { retriedAtStart: deps.retriedAtStart }),
    ...(deps.holds === undefined ? {} : { holds: deps.holds }),
    ...(deps.withExtensions === undefined ? {} : { withExtensions: deps.withExtensions }),
    log: (message) => { console.warn(message) },
    checkedByBuild: carriedBy,
    settle: (site, origin) => {
      // The protocol rows the build adds are the browser's own: among the schemes that share an identity they stand after every earlier own row and ahead of any a person added.
      base.integrations.change((entries) => ({ ok: true, entries: landOwnClaims(entries, own, origin) }))
      for (const [declarationId, start] of Object.entries(site.starts ?? {})) {
        if (start.onDemand === true) switchBackgroundOff(base.integrations, origin, declarationId)
        const { aheadOf } = start
        if (aheadOf !== undefined) base.integrations.change((entries) => placeAhead(entries, origin, declarationId, aheadOf))
        if (start.off !== true && start.active !== true) continue
        const rows = base.integrations.entries().filter((row) => !row.builtIn && row.origin === origin && row.declaration?.id === declarationId)
        for (const row of rows) {
          base.integrations.change((entries) => start.off === true ? setState(entries, { id: row.id, key: row.key }, 'off', { enforced: true }) : takeKeyUnlessChosen(entries, { id: row.id, key: row.key }))
        }
      }
    },
    runnerFor: (site, origin, files, notices) => {
      const declared = declaredBy(site, files)
      return createInstallRunner({
        ...base,
        ...overFiles(base, deps.userData, origin, files, deps.packageOrigins?.has(origin) === true),
        ...(carried === undefined ? {} : { siteExtensions: carried }),
        ...(deps.packageOrigins?.has(origin) === true ? { addedByBuild: addedByBuildOf(origin, declared) } : {}),
        ...(carriedBy(site, origin) ? { carriedByBuild: cameWithBuildOf(origin, declared) } : {}),
        ...(site.ownWallet === true ? {} : { judge: withoutKeys }),
        ask: async (_caller, spec) => {
          if (spec.kind === 'notice') notices.push(spec.message)
          return answerAsDrawn(spec)
        },
        publisher: async () => ({ ok: true, publisher: site.publisher })
      }, deps.turns)
    }
  })
}

/** Switches off the Background execution the install gave `declarationId` of `origin`: the person's own switch in Integrations turns it on. */
function switchBackgroundOff (integrations: IntegrationsService, origin: string, declarationId: string): void {
  const principal = integrationPrincipal(origin, declarationId)
  const record = principal === null ? undefined : integrations.grants.get(principal)
  if (record === undefined) return
  integrations.grants.put({ ...record, grants: record.grants.map((item) => item.id === BACKGROUND_GRANT_ID ? { ...item, on: false } : item) })
}

/** Starts the pre-install of `deps.sites`; what happened to each comes back through the promise, which a caller that needs the rows awaits and one that does not leaves running. */
export function startPreinstalls (deps: StartPreinstallsDeps): Promise<readonly PreinstallResult[]> {
  landClaimsOnce({ integrations: deps.install.integrations, own: ownOf(deps), userData: deps.userData })
  const { moves } = deps
  // The same marks the first add carries: the package's rows are the browser's own, and no test host is started where this start starts none.
  const vouched = (listed: ListedSite, origin: string, files: ReadonlyMap<string, Uint8Array>): Partial<InstallRunDeps> => {
    const declared = declaredBy(listed.site, files)
    return {
      ...(deps.packageOrigins?.has(origin) === true ? { addedByBuild: addedByBuildOf(origin, declared) } : {}),
      ...(deps.testHosts !== 'not-for-carried' || deps.packageOrigins?.has(origin) !== true || listed.fromBuild !== true ? {} : { carriedByBuild: cameWithBuildOf(origin, declared) })
    }
  }
  return moves === undefined ? preinstallerOf(deps).run() : moveCarriedCopies({ ...deps, moves, vouched }).then(async () => await preinstallerOf(deps).run())
}

/**
 * After the passes that gave `passes`: while one of them left a site refused for a passing reason, or cancelled, waits `waitsMs[n]` and tries each such site once more (a round of
 * `deps.sites`), up to one round for each wait. A try that is not counted never uses up the site's tries, so what is still refused after the last round is tried at the next start.
 * Meant to run in the background; `wait` is the clock. Resolves with the last round's results, or none when nothing was refused for a passing reason.
 */
export async function retryPreinstalls (deps: StartPreinstallsDeps, passes: readonly PreinstallResult[], waitsMs: readonly number[], wait: (ms: number) => Promise<void> = sleep): Promise<readonly PreinstallResult[]> {
  let last: readonly PreinstallResult[] = []
  let pending = passes.some((result) => isPassingOutcome(result.outcome))
  for (const ms of waitsMs) {
    if (!pending) break
    await wait(ms)
    last = await preinstallerOf(deps).again()
    pending = last.some((result) => isPassingOutcome(result.outcome))
  }
  return last
}
