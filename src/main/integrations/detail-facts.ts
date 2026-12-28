// What an integration's own page reads of the running browser, put together from the parts that know it: the standards (a
// code's title, the integration levels), the broker (the codes the sites hold), the Web3 Score of the offering site and the
// built-in nodes that can be restarted.
import type { Broker } from '../../broker/broker-contracts.js'
import type { CapabilityKind } from '../../contracts/index.js'
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { entryProvides } from '../../integrations/dependency-graph.js'
import type { SofteningLookup } from '../consent/score-softening.js'
import { codeIconOf } from '../consent/code-grant-facts.js'
import { budgetSettings } from '../standards/budget-rows.js'
import type { StandardsService } from '../standards/standards-service.js'
import { browserCallsOf } from './browser-calls.js'
import type { DetailFacts, LevelFact, SiteCodeGrant } from './entry-detail.js'
import type { RowActionLookup } from './row-actions.js'
import { useGroupSettings } from './use-groups.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationHealth } from '../../integrations/health.js'

/** How long the page waits for the score providers to rate a connection, and for the offering site's own score. */
const RATING_WAIT_MS = 1_500

export interface DetailFactsSources {
  readonly standards: Pick<StandardsService, 'view' | 'connectionLevels' | 'providers'>
  readonly healthOf: (entry: IntegrationEntry) => IntegrationHealth
  /** Absent before the broker starts: no site holds a grant then. */
  readonly broker?: Pick<Broker, 'app' | 'use'> | undefined
  /** The broker as it is now, for what is read at each ask: the broker is published after the pages start. Absent, no integration shows a limit. */
  readonly brokerNow?: () => Pick<Broker, 'use' | 'app' | 'grant'> | undefined
  readonly softeningFor?: SofteningLookup | undefined
  readonly restarts: RowActionLookup
  readonly clears?: RowActionLookup
  /** Whether the router passes over the host of this principal now; read at each ask, since the hosts start after the pages. */
  readonly skipped?: DetailFacts['skipped']
  /** Whether a row that is on can answer now; read at each ask, since Health starts after the pages. */
  readonly serves?: DetailFacts['serves']
  /** The names of the USB devices approved for an installed Account; read at each ask, since the device feature starts after the pages. */
  readonly approvedDevices?: DetailFacts['approvedDevices']
  /** Whether an installed Account answered another key for an address it gave before. */
  readonly keyChanged?: DetailFacts['keyChanged']
  readonly keyChangedSince?: DetailFacts['keyChangedSince']
  /** Why the newer version of a site is not applied; read at each ask, since the updates start after the pages. */
  readonly updateHeldBack?: DetailFacts['updateHeldBack']
  /** Whether the site is one of the packages the build carries; read at each ask, so its page says it came with the browser in place of a count of tests. */
  readonly carried?: DetailFacts['carried']
  /** Whether a record this version cannot read holds the files of a site. */
  readonly keptFiles?: DetailFacts['keptFiles']
  /** Whether the person switched off the standard that defines a code; read at each ask. */
  readonly standardOff?: DetailFacts['standardOff']
  /** The folder an unpacked origin is served from, read at each ask, since the install starts after the pages. */
  readonly folderName?: DetailFacts['folderName']
}

/** The provider that answers for a row: a built-in's is the one its row names, an installed one is told apart by its row's id, and a field an installed row carries is never read. */
export const providerIdOf = (entry: IntegrationEntry): string => (entry.builtIn ? entry.provider : undefined) ?? entry.id

async function within<T> (work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, ms) })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

export function detailFactsOf (sources: DetailFactsSources): DetailFacts {
  const { standards, broker, softeningFor } = sources
  return {
    titleOf: (code) => standards.view.describe(code)?.title,
    iconOf: (code) => codeIconOf(standards.view, code),
    healthOf: sources.healthOf,
    browserCallsDetail: (declaration) => browserCallsOf(declaration, standards.view)?.detail,
    connectionOf: async (entry) => {
      const asked = await within(standards.connectionLevels.refresh(providerIdOf(entry), RATING_WAIT_MS), RATING_WAIT_MS + 500)
      return asked ?? standards.connectionLevels.levelOf(providerIdOf(entry))
    },
    ...(softeningFor === undefined ? {} : {
      scoreOf: async (origin: string): Promise<LevelFact | undefined> => {
        const answer = await within(softeningFor(origin, true), RATING_WAIT_MS)
        const badge = answer?.badge
        return badge?.level != null && badge.by !== undefined ? { level: badge.level, by: badge.by } : undefined
      }
    }),
    siteGrants: () => {
      if (broker === undefined) return []
      return broker.app.registeredOriginsSync().flatMap((origin): SiteCodeGrant[] =>
        broker.use.granted(origin).map((held) => ({ origin, code: held.code, grantedAt: held.grantedAt })))
    },
    ...(broker === undefined && sources.brokerNow === undefined ? {} : { heldKind: (principal: string, kind: CapabilityKind) => (sources.brokerNow?.() ?? broker)?.app.heldSync(principal, kind) === true }),
    ...(sources.brokerNow === undefined ? {} : {
      allowKind: async (principal: Principal, kind: CapabilityKind, patterns: readonly string[]) => {
        const live = sources.brokerNow?.()
        if (live === undefined) throw new Error('the broker has not started')
        await live.grant(principal, kind, patterns)
      }
    }),
    restarts: sources.restarts,
    ...(sources.brokerNow === undefined ? {} : { budgets: budgetSettings(sources.brokerNow, (code) => standards.view.describe(code)?.title) }),
    ...(sources.brokerNow === undefined ? {} : { useGroups: useGroupSettings({ view: standards.view }, sources.brokerNow) }),
    ...(sources.clears === undefined ? {} : { clears: sources.clears }),
    isCoreAnswered: (code, group) => standards.view.isCoreAnswered(code, group),
    switchedOff: (entry) => {
      const id = providerIdOf(entry)
      return entryProvides(entry).flatMap((code) => moduleCodeOf(code) ?? []).some((module) => standards.providers.held(module).some((provider) => provider.id === id && provider.switchedOff?.() === true))
    },
    ...(sources.skipped === undefined ? {} : { skipped: sources.skipped }),
    ...(sources.serves === undefined ? {} : { serves: sources.serves }),
    ...(sources.approvedDevices === undefined ? {} : { approvedDevices: sources.approvedDevices }),
    ...(sources.keyChanged === undefined ? {} : { keyChanged: sources.keyChanged }),
    ...(sources.keyChangedSince === undefined ? {} : { keyChangedSince: sources.keyChangedSince }),
    ...(sources.updateHeldBack === undefined ? {} : { updateHeldBack: sources.updateHeldBack }),
    ...(sources.carried === undefined ? {} : { carried: sources.carried }),
    ...(sources.keptFiles === undefined ? {} : { keptFiles: sources.keptFiles }),
    ...(sources.standardOff === undefined ? {} : { standardOff: sources.standardOff }),
    ...(sources.folderName === undefined ? {} : { folderName: sources.folderName })
  }
}
