// Wires the pre-install to the browser: for each listed packet or site, an install runner made of the install's own parts with three things changed.
// The manifest and the files come from the site's snapshot and not the network; the question is answered as it is drawn, with only the groups the packet's listing takes switched on
// (`PacketRowStart.takes`); and the publisher recorded is the one the build read. Every check the runner makes is the one a person's install meets, and the icon the question shows is read from
// the files being added, as an Add reads it. The runner and its parts are handed
// in here and never to the install request, so no page, no IPC message and no test hook can ask for this path.
import { originFromUrl } from '../../broker/policy/origin.js'
import { setState, takeKeyUnlessChosen } from '../../integrations/registry-edit.js'
import { fetchManifestAtRoot } from '../../loader/fetch/manifest-at-root.js'
import { bundlesNamedBy, createIntegrationBundles } from '../integrations/integration-bundles.js'
import { createInstalledIcons } from '../integrations/installed-icons.js'
import type { SiteExtensions } from '../integrations/carried-extensions.js'
import { createInstallRunner } from '../integrations/install-runner.js'
import type { InstallRunDeps } from '../integrations/install-runner.js'
import type { Turns } from '../integrations/turns.js'
import { FILES_RESOLVER, filesFetch } from '../shipped-bundle/files-fetch.js'
import { answerAsDrawn } from './as-drawn.js'
import type { Holds } from './holds.js'
import type { ListedSite } from './listed.js'
import { sleep } from './launch.js'
import type { QuitNotice } from './launch.js'
import { createPreinstallRecord } from './record.js'
import { createPreinstaller, isPassingOutcome } from './run.js'
import type { PreinstallResult, Preinstaller } from './run.js'

export interface StartPreinstallsDeps {
  /** The install's own deps. The parts a person's install uses and a first start must not (replace offers, the AI agents switch, updates) are left out here; the extensions a site carries are added as a first start adds them. */
  readonly install: InstallRunDeps
  /** The turns the install and the removals share, so a pre-install never overlaps either. */
  readonly turns: Turns
  readonly userData: string
  readonly privateSession: boolean
  /** Whether the extensions a packet or a site carries are added too (`PreinstallDeps.withExtensions`): they follow the default profile's seeds, which `../default-profile/` reads. Absent, they are added. */
  readonly withExtensions?: boolean
  /** The packets or the sites to add, from `listedSites`, in the order they are added. */
  readonly sites: readonly ListedSite[]
  /** The quit's notice (`launch.ts`): a try under way is ended by it and nothing is begun after it. */
  readonly quit?: QuitNotice
  /** Whether a site given up is tried again at each start (`PreinstallDeps.retriedAtStart`). */
  readonly retriedAtStart?: (origin: string) => Promise<boolean>
  /** Takes every site of a pass for the length of the pass (`PreinstallDeps.holds`), so the person's Try again waits for it. */
  readonly holds?: Holds
}

/** The pre-installer of `deps.sites`, over a record read afresh from the profile's file. */
function preinstallerOf (deps: StartPreinstallsDeps): Preinstaller {
  const { updates: _updates, replaceOffer: _replaceOffer, agentSwitch: _agentSwitch, siteExtensions, ...base } = deps.install
  // An extension a packet carries is added without a question and pinned, and one the browser carried unpacked under the package the build pairs with the packet's site is taken over by it.
  const carried: SiteExtensions | undefined = siteExtensions === undefined
    ? undefined
    : { ...siteExtensions, install: async (file, caller) => await siteExtensions.install({ ...file, preinstall: { holds: base.packageNames.paired } }, caller) }
  return createPreinstaller({
    sites: deps.sites,
    record: createPreinstallRecord({ userData: deps.privateSession ? undefined : deps.userData, log: (message) => { console.warn(message) } }),
    privateSession: deps.privateSession,
    ...(deps.quit === undefined ? {} : { quit: deps.quit }),
    ...(deps.retriedAtStart === undefined ? {} : { retriedAtStart: deps.retriedAtStart }),
    ...(deps.holds === undefined ? {} : { holds: deps.holds }),
    ...(deps.withExtensions === undefined ? {} : { withExtensions: deps.withExtensions }),
    log: (message) => { console.warn(message) },
    settle: (site, origin) => {
      for (const [declarationId, start] of Object.entries(site.starts ?? {})) {
        if (start.off !== true && start.active !== true) continue
        const rows = base.integrations.entries().filter((row) => !row.builtIn && row.origin === origin && row.declaration?.id === declarationId)
        for (const row of rows) {
          base.integrations.change((entries) => start.off === true ? setState(entries, { id: row.id, key: row.key }, 'off', { enforced: true }) : takeKeyUnlessChosen(entries, { id: row.id, key: row.key }))
        }
      }
    },
    runnerFor: (site, origin, files, notices) => {
      const fetch = filesFetch(origin, files)
      const bundles = createIntegrationBundles({ userData: deps.userData, fetch, resolve: FILES_RESOLVER, now: base.now, named: () => bundlesNamedBy(base.integrations.grants) })
      return createInstallRunner({
        ...base,
        loader: {
          ...(base.loader.pinFor === undefined ? {} : { pinFor: base.loader.pinFor }),
          readManifest: async (hintedUrl) => {
            if (originFromUrl(hintedUrl) !== origin) return { kind: 'unread', reason: `${hintedUrl} is not the site this snapshot holds` }
            const read = await fetchManifestAtRoot(fetch, FILES_RESOLVER, origin, undefined)
            return read.kind === 'app' ? { kind: 'app', canonicalOrigin: origin, manifest: read.manifest, bytes: read.bytes, content: undefined } : read
          }
        },
        bundles,
        ...(carried === undefined ? {} : { siteExtensions: carried }),
        icons: createInstalledIcons(bundles, base.packageNames),
        takes: (declarationId) => site.starts?.[declarationId]?.takes,
        ask: async (_caller, spec) => {
          if (spec.kind === 'notice') notices.push(spec.message)
          return answerAsDrawn(spec)
        },
        publisher: async () => ({ ok: true, publisher: site.publisher })
      }, deps.turns)
    }
  })
}

/** Starts the pre-install of `deps.sites`; what happened to each comes back through the promise, which a caller that needs the rows awaits and one that does not leaves running. */
export function startPreinstalls (deps: StartPreinstallsDeps): Promise<readonly PreinstallResult[]> {
  return preinstallerOf(deps).run()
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
