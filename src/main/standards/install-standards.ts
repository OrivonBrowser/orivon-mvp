// Puts the browser's own providers into the standards of the process, puts the person's registry in charge of their
// order, and makes `orivon.trust.websiteScore` one of their callers. Called once, from the main process, after the Web3
// Score lookup exists.

import type { WebsiteScore } from '../../contracts/index.js'
import type { Principal } from '../../broker/policy/principal.js'
import { topLevel } from '../../standards/call-context.js'
import { answeredByMode } from '../agent-floor/answered-by-mode.js'
import { createIntegrationListProvider } from '../newtab/integration-list-provider.js'
import { isDashboardSessionFor } from '../newtab/dashboard-sessions.js'
import { setNameLookupReader } from '../diagnostics/name-lookup-hook.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import { installConfirmEachCall } from './confirm-each-call/install-confirm-each-call.js'
import { installSiteLimit } from './site-limit/install-site-limit.js'
import { exposeRoutingForTests } from '../dev/dev-integrations.js'
import { identityOfEntry } from '../integrations/integration-verdicts.js'
import { ownConditionsOf } from '../integrations/own-conditions.js'
import { packageAnswered } from '../integrations/package-use.js'
import { defaultHealth } from '../integrations/page-rows.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import type { PageScoreLookup } from '../browsing/page-score-lookup.js'
import { lendCarries } from '../integration-host/install-carries.js'
import type { IntegrationLifetime } from '../integration-host/lifetime-manager.js'
import type { PreviewAccess } from '../preview/preview-ports.js'
import type { SubsystemContext } from '../registry.js'
import { publishWebsiteScore } from '../registry-marks.js'
import { createNetworkNodes, registerNodeConditions } from '../network-nodes/builtins.js'
import { installAnnouncer, installPublishingHold } from '../announce/install-announcer.js'
import { spelledAsContenthash } from '../announce/published-addresses.js'
import type { PortWay } from '../announce/install-announcer.js'
import { keptNames } from '../announce/kept-names-store.js'
import type { PublishingHold } from '../announce/publishing-hold.js'
import type { ForgetNotices, PublishingInputs } from '../announce/install-announcer.js'
import { installIpfsPackage, keepsRootThrough, publishedRootsThrough } from '../../packages/ipfs/main/index.js'
import type { KeptByOthers } from '../announce/pin-port.js'
import type { PinningSide, Withdrawer } from '../announce/pin-after-announce.js'
import { seatPublishedAddresses } from '../wallet/published-seat.js'
import { installSwarmPublisher } from '../../packages/swarm/main/index.js'
import { installPublishGate } from '../publish-scan/check-before-publish.js'
import { nodeConditions } from '../network-nodes/node-conditions.js'
import { BUILTIN_ROW_PROVIDERS, RATER, WALLET_PROVIDER_BY_CODE, rateBuiltins } from './builtin-providers/builtin-connection.js'
import { originOf, type BuiltinEnvironment, type BuiltinVerifier } from './builtin-providers/environment.js'
import { createCryptoAccessProvider } from './builtin-providers/crypto-access.js'
import { createDataFetchProvider } from './builtin-providers/data-fetch.js'
import { createNameLookupCounts } from './builtin-providers/name-lookups.js'
import { createIpfsPreviewProvider } from './builtin-providers/ipfs-preview.js'
import { createSwarmPublishProvider } from './builtin-providers/swarm-publish.js'
import { createWeb3ScoreProvider } from './builtin-providers/web3-score.js'
import { fixtureNamesProviders } from './fixture-names.js'
import { FIXTURE_NODE_IN_PLACE_OF, fixtureNodeProvider } from './fixture-node.js'
import { isConnectionLevel, type ConnectionSource } from './connection-levels.js'
import { hostedProvidersOf, servedByRoutes } from './hosted-providers.js'
import { hostedWiringOf } from './hosted-wiring.js'
import { installAgentReads } from './install-agent-reads.js'
import { installModels } from './install-models.js'
import { installWebFetch } from './install-web-fetch.js'
import type { ModelInputs } from './install-models.js'
import { createRegistryProviders } from './registry-providers.js'
import { firstAnswering } from './followed-code.js'
import { protocolRowsOfContext } from '../verifier/protocol-trust.js'
import { readerWordCounts, useReaderWordRule } from '../verifier/reader-word.js'
import { sourceLevelOf } from '../verifier/source-level.js'
import type { StandardsService } from './standards-service.js'

export interface InstallStandardsInputs {
  readonly websiteScore: PageScoreLookup
  /** The Web3 Score providers' side of an installed provider's level: they judge the integration that answers as they judge any other. */
  readonly integrationScores: Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown'> & Partial<Pick<MixedScoreClient, 'integrationPending'>>
  readonly verifier: BuiltinVerifier
  /** What the person's model connections are given of the browser; without it there are none. */
  readonly models?: ModelInputs
  /** The folder of the profile, where what the person answered about the websites a page reader may read is kept; without it the answers last for the run. */
  readonly profileFolder?: string
  /** The windows, for the question a site's spent daily limit puts to the person over the tab it began in; without it such a call is refused at once. */
  readonly windows?: Pick<WindowRegistry, 'findOwner'>
  /** Shows a folder a site keeps in a preview tab, and runs one it keeps or hands in in a view nobody sees; without it `previewOpen`, `previewInspect` and `previewInspectFolder` are unavailable. */
  readonly previews?: PreviewAccess
  /** Whether the person has named a relay the node publishes through; without it none is. */
  readonly publishRelaySet?: () => boolean
  /** The router's port as a way for visitors to reach this computer; without it only a relay is one. */
  readonly publishPort?: PortWay
  /** The browser's earlier setting of opening a port on the router: lent once to the node page of the package that holds a router grant. */
  readonly earlierOpenPort?: () => boolean
  /** Whether the person keeps published sites announced; without it they are. */
  readonly announcing?: () => boolean
  /** What keeps the IPFS node running while something is published from it: the node, the question of what it keeps and the person's switch. Without it nothing is kept running. */
  readonly publishing?: Omit<PublishingInputs, 'folder' | 'privateSession' | 'relaySet' | 'log'>
  /** How many times a partition of a principal has been retired, which a Delete of its site does: what the person said yes to before that is asked again. */
  readonly retirementsOf?: (principal: string) => number
  /** For a caller that stopped announcing a folder: which folders another caller still keeps or announces, so the pinning service keeps the copy they rely on. Without it no copy is let go of when a page stops announcing. */
  readonly keptByOthersOf?: (who: Withdrawer) => KeptByOthers
  /** Told when a Delete removed announces or lasting addresses and when cached data was cleared. */
  readonly forgets?: ForgetNotices
  /** What Delete did to announces and lasting addresses so far, in counts for the report. */
  readonly deletes?: () => Readonly<Record<string, number>>
  /** Replaces the salt every stamp handed to an integration's host is made with, and sleeps a verifier host that runs so it starts again with the new one, for a start that finds a clear a quit cut short: it finishes the clear before any call is answered. Without it such a start keeps every stamp owed and the mark in place. */
  readonly replaceSalt?: () => void
  readonly now?: () => number
}

const SCORE_CODE = 'WEB3_SCORE_0_1'
const NO_SCORE: WebsiteScore = { provider: null, level: null }

/** The codes of the cryptocurrencies with a row that is on, in the registry as it is now. A browser-only code is no cryptocurrency, and a page is never told it exists. */
function cryptoCodesOn (ctx: SubsystemContext, browserOnly: (code: string) => boolean): readonly string[] {
  const rows = ctx.integrations?.entries() ?? []
  return [...new Set(rows.filter((row) => row.type === 'crypto' && row.state === 'on' && !browserOnly(row.key)).map((row) => row.key))].sort()
}

/** Adds the providers the browser ships, rates them, and publishes `ctx.websiteScore` as a call of `WEB3_SCORE_0_1`. Throws when the standards have not started. Answers what keeps the IPFS node running while something is published, when it was given the means: its caller resumes it once the settings are read. */
export function installStandards (ctx: SubsystemContext, { websiteScore, integrationScores, verifier, models, profileFolder, windows, previews, publishRelaySet = () => false, earlierOpenPort, publishPort, announcing, publishing, retirementsOf, keptByOthersOf, forgets, deletes, replaceSalt, now = Date.now }: InstallStandardsInputs): PublishingHold | undefined {
  const standards = ctx.standards
  if (standards === undefined) throw new Error('the standards have not started')
  const nameLookups = createNameLookupCounts()
  setNameLookupReader(nameLookups.read)
  // What an AI agent was shown, and the question asked when it composes an address of its own.
  installAgentReads(ctx, standards.view, now)
  // Read at each call: the routes may be published after the standards.
  const env: BuiltinEnvironment = {
    now,
    partiesOf: (context) => standards.router.partiesOf(context),
    routedApp: servedByRoutes(ctx).routedApp,
    // Read at each call, as the registry is: what a principal is, is what the person's rows say and never what a call says of itself.
    isAgent: (principal) => (ctx.integrations?.entries() ?? []).some((entry) => entry.principal === principal && entry.type === 'ai-agent'),
    isProtocol: (principal) => (ctx.integrations?.entries() ?? []).some((entry) => entry.principal === principal && entry.type === 'protocol'),
    ...(previews !== undefined && { previews, inspections: previews.inspect, folderInspections: previews.inspectFolder }),
    noteServed: (caller, code, group, name) => {
      const origin = originOf(caller)
      if (origin !== undefined) standards.served.note(origin, code, group, name)
    }
  }
  // A chain that serves an AI agent or a protocol integration follows no offchain lookup, whichever node reads for it.
  standards.followNoOffchain((party) => env.isAgent?.(party) === true || env.isProtocol?.(party) === true)
  // How each lookup of a name ended, whichever provider answered it: the router sees the end of every call, so the count holds for a resolver the person installed as for any other.
  standards.countLookups(nameLookups.note)
  // The check before a publish is built here, beside the providers that keep content, and the announcer that calls it after it.
  // Whether a site keeps a folder is asked of the store the folder was kept in, as the site would ask it.
  const keeps = keepsRootThrough(standards.router.forBroker)
  installPublishGate(verifier, keeps, retirementsOf, answeredByMode)
  // The names sites keep put again are read before the host starts and handed to it, so a start puts them once the node is ready.
  keptNames.open(profileFolder, ctx.privateSession)
  const hold = publishing === undefined ? undefined : installPublishingHold({ ...publishing, folder: profileFolder, privateSession: ctx.privateSession, relaySet: publishRelaySet, ...(publishPort !== undefined && { portOpens: publishPort.opens }) })
  // The sites the browser knows: what the package's copy at the pinning service and its move of the names sites kept are made over.
  const knownSites = (): readonly string[] => [...new Set(ctx.broker?.app.persistedAppsSync().map((site) => site.origin) ?? [])]
  const pinning = installIpfsPackage(ctx, { folder: profileFolder, isPrivate: ctx.privateSession, sites: { callers: knownSites, announced: publishedRootsThrough(standards.router.forBroker) }, ...(verifier.verifierSiteIdNow !== undefined && { keptNamesOwners: { principals: knownSites, siteIdOf: verifier.verifierSiteIdNow } }), ...(earlierOpenPort !== undefined && { earlierOpenPort }), callInternal: () => async (...call) => await standards.router.callInternal(...call) })
  // What a packet's listing says a page takes over from the profile is lent to that page once, when its host starts: this runs before any host does.
  lendCarries({ folder: profileFolder, isPrivate: ctx.privateSession, broker: () => ctx.broker })
  // Without a way to ask which other sites keep a folder, none is let go of at the service.
  const announcerPinning: PinningSide = { name: pinning.service.name, keep: pinning.service.keep, states: pinning.service.states, release: async (cid, who, signal) => await pinning.service.release(cid, signal, keptByOthersOf?.(who) ?? (async () => undefined)) }
  const announcer = installAnnouncer({ verifier, previews, relaySet: publishRelaySet, ...(publishPort !== undefined && { port: publishPort }), pinning: announcerPinning, ...(announcing !== undefined && { announcing }), answeredByMode, ...(retirementsOf !== undefined && { retirementsOf }), ...(hold !== undefined && { publishing: hold }), ...(forgets !== undefined && { forgets }), ...(deletes !== undefined && { deletes }) })
  // The keys of the feeds a site publishes under are sealed in the profile folder: without one there is nothing to seal them in, and nothing is published.
  const swarmPublishing = profileFolder === undefined ? undefined : installSwarmPublisher({ yes: announcer.yes, ...(retirementsOf !== undefined && { retirementsOf }), answeredByMode, folder: profileFolder, privateSession: ctx.privateSession })
  // The signing sheet of a name system's call reads the addresses the announcer published for the site that asks.
  seatPublishedAddresses(async (call) => spelledAsContenthash(await announcer.publishedAddresses(call)))
  standards.providers.add(createWeb3ScoreProvider(websiteScore, env))
  // A test build's suite may stand a node of its own first among the rows of the codes it lists.
  const fixtureNode = fixtureNodeProvider(env)
  if (fixtureNode !== undefined) standards.providers.add(fixtureNode, { inPlaceOf: FIXTURE_NODE_IN_PLACE_OF })
  // A test build's suite may map names to records, owners and accounts, answered at the turn of the last resolver of the name's namespace.
  for (const { provider, inPlaceOf } of fixtureNamesProviders(verifier, env)) standards.providers.add(provider, { inPlaceOf })
  const made = createNetworkNodes({ ...env, report: nodeConditions.reporter, callInternal: async (...call) => await standards.router.callInternal(...call) })
  registerNodeConditions(ownConditionsOf(ctx), nodeConditions)
  for (const node of made) {
    standards.providers.add(node.provider)
    if ('level' in node.rating) standards.connectionLevels.rate(node.provider.id, { ...node.rating, by: RATER })
    else standards.connectionLevels.follow(node.provider.id, firstAnswering(standards, { code: node.rating.follows.code, groups: [node.rating.follows.group] }))
  }
  // The code of the cryptocurrencies this browser supports is answered by the browser and by no provider an integration adds.
  standards.providers.add(createCryptoAccessProvider(() => cryptoCodesOn(ctx, (code) => standards.view.isBrowserOnly(code))), { core: true })
  // The list of what is installed is answered by the browser too; the health is read at each call, as it is published after the standards, and without the payments in progress, which no site is told of.
  standards.providers.add(createIntegrationListProvider({ entries: () => ctx.integrations?.entries() ?? [], healthOf: (row) => ctx.integrationHealth?.listedHealthOf(row) ?? defaultHealth(row) }, {
    partiesOf: env.partiesOf,
    isDashboardPage: (contents, origin) => {
      const pick = ctx.dashboard?.pick()
      const session = (contents as { readonly session?: unknown } | null)?.session
      return pick?.kind === 'integration' && pick.origin === origin && typeof session === 'object' && session !== null && isDashboardSessionFor(session, origin)
    }
  }), { core: true })
  // How the person's providers rate a reader: a page's `fetch`, the host's reads of a principal's code and the record of a grant are held to the one rule.
  const readerCounts = readerCountsOf(ctx, integrationScores)
  useReaderWordRule(readerCounts)
  // Content a page fetches by its address is read by the browser through the person's rows for its type, never by a provider an integration adds.
  standards.providers.add(createDataFetchProvider(verifier, env, readerCounts), { core: true })
  // The preview of a folder a site keeps is the browser's alone: a tab of its own, read from that site's space, never asked of an integration that declares IPFS_0_2.
  standards.providers.add(createIpfsPreviewProvider(env), { core: true })
  // Publishing to Swarm is the browser's alone for the same reason, and the keys of the feeds it signs never leave this process.
  if (swarmPublishing !== undefined) standards.providers.add(createSwarmPublishProvider(swarmPublishing.publisher, env), { core: true })
  // A public page is read as text by the browser too, for an integration that asks, after the person said yes to its website.
  installWebFetch(ctx, standards, env, profileFolder)
  rateBuiltins(standards.connectionLevels)
  standards.connectionLevels.attach(connectionSourceOf(ctx, integrationScores))

  // The daily budgets of metered groups are the broker's, which starts after the standards: the router asks for them at each call.
  standards.budgetsFrom(() => ctx.broker?.use.budgets)
  // A call of a group its standard marks "confirm each call" is put to the person over the tab it came from, and goes on only if they say yes, or the person's Auto mode says it for an AI agent.
  installConfirmEachCall(ctx, standards, { yes: announcer.yes, answeredByMode, retirementsOf })
  // A site's call refused for a limit the site has spent is put to the person over its tab, and goes on if they raise it.
  if (windows !== undefined) installSiteLimit(ctx, standards, windows)

  // A node or the ENS resolver answers while its row in the registry is on, and in the place the person gave it. The Web3 Score rows are not bound here: the one provider above answers through the lookup, which asks every score row that is on, and it answers after the rows.
  if (ctx.integrations !== undefined) {
    const hosted = hostedProvidersOf(ctx, standards, hostedWiringOf({ stamp: verifier.verifierCodePartition, ...(verifier.verifierSiteId === undefined ? {} : { siteId: verifier.verifierSiteId }), ...(verifier.siteIds === undefined ? {} : { siteIds: verifier.siteIds }), profileFolder, privateSession: ctx.privateSession, replaceSalt }))
    // The record of how each hosted integration answers starts with the hosts, after the standards: it is read at each call.
    const lifetime = (): IntegrationLifetime | undefined => ctx.integrationHost?.lifetime
    standards.observe({ asked: (id) => lifetime()?.outcomes.asked(id) ?? true, answered: (id) => { lifetime()?.outcomes.answered(id); packageAnswered(id) }, missed: (id, askedAt) => { lifetime()?.outcomes.missed(id, askedAt) } })
    const table = createRegistryProviders({ integrations: ctx.integrations, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code), hosted: hosted.providerFor, shared: (entry) => entry.type === 'crypto' && Object.hasOwn(WALLET_PROVIDER_BY_CODE, entry.key) ? WALLET_PROVIDER_BY_CODE[entry.key] : undefined, skip: (principal) => lifetime()?.skipped(principal) === true, scoped: (code, caller, wide) => ctx.onTheFly?.providersFor(code, caller, wide) ?? [], registry: standards.view })
    for (const [row, provider] of Object.entries(BUILTIN_ROW_PROVIDERS)) table.bind(row, provider)
    for (const node of made) table.bind(node.rowId, node.provider.id)
    const installed = models === undefined ? undefined : installModels(ctx, standards, (row, provider) => table.bind(row, provider), models)
    standards.providers.govern(installed === undefined ? table : installed.forSites(table))
    exposeRoutingForTests({
      addProvider: (id, code) => { standards.providers.add({ id, name: id, where: 'this computer', codes: [code], call: async () => id }) },
      bind: (rowId, providerId) => { table.bind(rowId, providerId) },
      answering: (code, caller) => standards.providers.providersFor(code, caller as Principal | undefined).map((provider) => provider.id)
    })
  }

  // The grant is the broker's check (`trust.score`); this is the same path a page's `use` reaches, so a score is one answer however it is asked.
  publishWebsiteScore(ctx, async (origin, address) => {
    const deadlineMs = standards.view.lookup(SCORE_CODE)?.functions['websiteScore']?.deadlineMs ?? 60_000
    try {
      const answer = await standards.useRouter.call({ ...topLevel(origin, now(), deadlineMs), code: SCORE_CODE, fn: 'websiteScore', args: [address] }, new AbortController().signal)
      return answer as WebsiteScore
    } catch (error) {
      // The call's contract rejects only `limit`: a score that could not be had is no level.
      if ((error as { code?: string }).code === 'limit') throw error
      return NO_SCORE
    }
  })
  return hold
}

/** Whether the word of the installed reader behind a row counts as the check of the bytes it served: the person's Web3 Score providers rate it as they rate every source (`readerWordCounts`). */
function readerCountsOf (ctx: SubsystemContext, scores: InstallStandardsInputs['integrationScores']): (row: string, settledFirst?: boolean) => Promise<boolean> {
  const levelFor = sourceLevelOf(ctx, {
    integrationFor: async (identity, waitMs, origin) => await scores.integrationFor(identity, waitMs, origin),
    integrationKnown: (identity, origin) => scores.integrationKnown(identity, origin),
    integrationPending: (identity, origin) => scores.integrationPending?.(identity, origin) === true
  }, protocolRowsOfContext(ctx))
  return async (row, settledFirst) => await readerWordCounts(row, levelFor, undefined, settledFirst === true)
}

/**
 * An installed provider's level is what the score providers say of the integration that answers, which they file under the identity its row and its install record give
 * (`identityOfEntry`, the one every other row of Integrations is judged under): the provider is named by its row's id or its principal, and its own declaration is never read for a level.
 */
function connectionSourceOf (ctx: SubsystemContext, scores: InstallStandardsInputs['integrationScores']): ConnectionSource {
  return {
    identityOf: (providerId) => {
      // A row that runs a bundle is filed under it, built in or installed; a built-in row with no principal is the browser's own, and Orivon rated it.
      const row = ctx.integrations?.entries().find((entry) => (!entry.builtIn || entry.principal !== undefined) && (entry.id === providerId || entry.principal === providerId))
      return row === undefined ? undefined : identityOfEntry(row, (principal) => ctx.integrations?.grants.get(principal))
    },
    ask: async (identity, waitMs) => { await scores.integrationFor(identity, waitMs) },
    known: (identity) => {
      const known = scores.integrationKnown(identity)
      return known !== undefined && isConnectionLevel(known.level) ? { level: known.level, by: known.by } : undefined
    },
    pending: (identity) => scores.integrationPending?.(identity) === true
  }
}
