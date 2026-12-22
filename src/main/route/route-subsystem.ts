// Starts the routes: the store of routed apps, the hub and the controller, wired to Electron's sessions, web contents
// and `login` event, and published as `ctx.routes` for the broker and the loader to read. Critical: if this failed, an
// app flagged as routed would go direct.

import { join } from 'node:path'
import { app, net, session, webContents } from 'electron'
import type { Session } from 'electron'
import { AppNotReady, beforeAppSessionServes } from '../../loader/electron/app-partitions.js'
import { setReachFoundNames, setReachIntegration, setReachRoute } from '../../loader/electron/reach-route.js'
import { embedPartitionFor } from '../embed/embed-guard.js'
import { publishRoutes } from '../registry.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { everywhereBeforeReady, readSettingBeforeReady, settingsFileProblem } from '../settings/settings-file.js'
import { isOriginPinnedSync } from '../../loader/electron/serve.js'
import { hasOwnPartition } from '../shell/app-session.js'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import { isPersistableOrigin } from '../../broker/policy/origin.js'
import { lookedUpDirect } from './name-relay/direct-lookup.js'
import { setLeavingRoutes } from './leaving-routes.js'
import { answerChallengeOnly, answerRouteChallenge, lookupSessionFor, setDirectLookupSource, setLookupSessionSource, setRouteChallengeSource } from './lookup-session.js'
import { followsSystem, hasOwnProxy } from './own-proxy.js'
import { migrateRouteKinds, moveNymProfileToProxy } from './kinds-migration.js'
import { migrateLegacySites } from './legacy-sites.js'
import { setOwnRequests } from './own-requests.js'
import { onSystemProxyAppliesChanged, setSystemProxyProbe, systemProxyAppliesNow, systemProxyChanged, systemProxyFor, systemProxyForEngineName } from './system-proxy.js'
import { noteHostRoad } from './host-road.js'
import { HOST_LOGIN, setHostLoginCredentials } from '../verifier/host-login-fork.js'
import { hostFrontCredentials } from './host-front-credentials.js'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import { prepareProfileSession, wakeProfileSession } from '../extensions/extensions-subsystem.js'
import { servedOrigin } from './served-origin.js'
import { ensureSiteSession, mainFrameGuardAnswer, mustLeaveSession, setSiteRoutes, setMadeSiteSessions, setSiteSessionEnsurer, siteProfileOf } from './site-routes.js'
import { createFoundDomainFence, foundRefusal } from './found-domain-fence.js'
import type { FoundDomain } from '../../protocols/found-domains.js'
import { foundDomainReading, foundNameJudge } from './found-domain-reading.js'
import { foundDomains } from './tunnel-domains-subsystem.js'
import { createNameFence } from './name-fence.js'
import { createSignInHold } from './sign-in-hold.js'
import { createNameHoldGuard } from './name-hold-guard.js'
import { installDecisionGate } from './decision-gate-wiring.js'
import { setReplyNote, setSpellingNote } from './front.js'
import { lastProxyConfig, trackProxySet } from './proxy-answers.js'
import type { RouteProxyConfig } from './route-controller.js'
import { reapplyAfterNetworkServiceRestart, reapplyToSessionsAfterNetworkServiceRestart } from '../sessions/network-service-runner.js'
import { holdNewSession } from './session-hold.js'
import { createBridgePriming } from './bridge-priming.js'
import { isPrimingRequest, primingGate } from './priming-gate.js'
import { letThroughNetworkServiceHold } from '../sessions/network-service-hold.js'
import { createDirectFetch } from './direct-fetch.js'
import { setMirrorStatusSource } from './proxy-mirror/mirror-status.js'
import type { MirrorStatus } from './proxy-mirror/mirror-status.js'
import { createPacFetch } from './proxy-mirror/pac-fetch.js'
import { createProxyMirror } from './proxy-mirror/proxy-mirror.js'
import type { ProxyMirror } from './proxy-mirror/proxy-mirror.js'
import { startSystemRead } from './proxy-mirror/early-read.js'
import type { SettingsReader } from './proxy-mirror/early-read.js'
import { settingsReader } from './proxy-mirror/settings-reader.js'
import { rememberStartProxy, startedWithProxy } from './start-proxy.js'
import { createSystemSessions } from './system-sessions.js'
import { guardOfSession, namesVerifierHost, setBridgeAnswer, setNameFrontAnswer, setOwnFrontAnswer, setRelayAnswer, VERIFIER_NAME_GUARD_ORDER, verifierNameFilter, verifierNameGuard } from './verifier-name-guard.js'
import { holdResolver } from '../privacy/resolver-hold.js'
import { createSiteSessions } from './site-sessions.js'
import { holdSiteSession } from './site-session-hold.js'
import { mergeOf } from './cookie-mirror/session-ready.js'
import { kindOfProfile, profilePartition, profilePartitionFor } from './site-partition.js'
import { tabChoiceOfContents, tabKindShowing } from './tab-tunnel.js'
import type { SiteSession } from './site-sessions.js'
import { ADDRESSES } from '../../protocols/address.js'
import { devEthNames, isDevEthName } from '../dev/eth-resolver.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { createNameFeed } from './proxy-mirror/name-feed.js'
import { frontAnswerOf } from './proxy-mirror/name-test.js'
import { announceWebsiteSession, forEachWebsiteSession } from '../sessions/website-sessions.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { createTemporaryRoutes, temporarySessionShowing } from './temporary-routes.js'
import { createNym } from './nym-launch.js'
import { createRouteService } from './route-service.js'
import { SHARED_ORIGIN } from './route-hub.js'
import type { TunnelKind } from './route-state.js'
import { forgetKeptFilesInProfile, idleHost, tunnelDefaultChanged } from '../verifier/verifier-subsystem.js'
import { nodeRouteDecidedBySystem } from '../verifier/node-route.js'
import { RouteStore } from './route-store.js'
import { profileIsolationSecret } from './isolation-secret.js'
import { startSessionsDeadEnd } from './dead-end.js'
import { launchedDeadEnd, releaseAppRequests, setLaunchDeadEnd } from './launch-dead-end.js'
import { launchMappedHosts } from './launch-mapped-hosts.js'
import { holdForFirstNameTable } from './first-name-table.js'
import { createProxiedLookup, providerFor } from './name-relay/proxied-lookup.js'
import { setNameLookupForgetter } from './name-relay/lookup-forget.js'
import { createRelayFailures } from './name-relay/relay-failures.js'
import { createSiteRefusals } from './site-refusals.js'
import type { RefusalWord } from './name-relay/relay-failures.js'
import { installRelayCallers } from './name-relay/pinned-endpoint.js'
import { createRelayLookup } from './name-relay/relay-lookup.js'
import { startRelayListener } from './name-relay/relay-listener.js'
import { createIntegrationFronts } from './integration-fronts.js'
import { installFrontEndpointsSeam } from './front-endpoints-test-seam.js'
import type { NameRelayLink } from './name-relay/relay-link.js'
import { createRefusalLog, setNameRelayStatusSource, setRelayReasonSource } from './name-relay/relay-status.js'
import { setBridgeSheetSource } from './bridge/bridge-sheet.js'
import { createRelaySwitch } from './name-relay/relay-switch.js'
import type { RelaySwitch } from './name-relay/relay-switch.js'
import type { DeadEnd } from './dead-end.js'

/** Sessions created before the controller exists, and after: each is adopted by the shared identity (`route-controller.ts`). */
const created: object[] = []
let adopt: ((created: Session) => void) | undefined
/** What `afterReady` leaves for `afterWindow`: the first read of the system's settings and the wait for the sessions to follow it. Set by `afterReady`, and undefined where that did not get this far. */
let settleSessions: (() => Promise<void>) | undefined
/** What `beforeReady` leaves for the mirror's first pass: the read of the computer's proxy settings, already started. Undefined where none was (a window held to a tunnel, or a source with nothing to read). */
let systemRead: SettingsReader | undefined

export const routeSubsystem: Subsystem = {
  name: 'route',
  critical: true,
  // Listening starts before Electron can create a session: one made before `afterReady` is adopted then. Its requests wait for its first proxy setting from the moment it is made (`session-hold.ts`).
  beforeReady: () => {
    // Before the dead end's own `--proxy-server`, which is not the start's.
    rememberStartProxy(app.commandLine)
    setLaunchDeadEnd(app.commandLine)
    app.on('session-created', (made) => {
      holdNewSession(made)
      if (adopt === undefined) created.push(made)
      else adopt(made)
    })
    // The read waits on a program, not on a session: it runs beside Chromium's own start, and the first pass finds it done. A proxy the start names outranks the computer's, which is then not read.
    systemRead = startedWithProxy() === undefined ? startSystemRead(process.platform, process.env, process.argv) : undefined
  },
  afterReady: async (ctx: SubsystemContext) => {
    await holdForFirstNameTable() // nothing the name router decides is applied before it has a table: the sessions stay held, and the requests with no session on the launch's dead end
    const userData = ctx.app.getPath('userData')
    // Had before any session is stopped, so that stopping one takes no waiting: the listener a stopped session is pointed at.
    const launched = launchedDeadEnd()
    const deadEnd: DeadEnd = await (launched ?? startSessionsDeadEnd()).catch(startSessionsDeadEnd)
    // The requests made with no session start on the dead end the launch switch names; the computer's own setting is theirs until the controller points them.
    if (launched !== undefined) await releaseAppRequests(async () => { await app.setProxy({ mode: 'system' }) })
    const deadEndRule = (): string => `http://127.0.0.1:${String(deadEnd.port)}`
    // A private window held to Nym starts with everything on it, whatever its settings file says: the sessions are stopped before the first request.
    const heldToNym = ctx.privateTunnel === 'nym'
    const savedKind = heldToNym ? 'nym' : readSettingBeforeReady(join(userData, 'settings.json'), 'network.route.kind')
    // A private window held to a tunnel can give no origin an `off` entry or another tunnel. A file written before each origin named its own took the tunnel that was the choice.
    const store = new RouteStore(ctx.privateSession ? null : join(userData, 'routes.json'), { ...(heldToNym ? { onlyKind: 'nym' as const } : {}), legacyKind: savedKind })
    // Before any session is made: the folder a session opens is moved first, and the choice is not guessed when the settings cannot be read.
    migrateRouteKinds(store, () => moveNymProfileToProxy(userData), settingsFileProblem(join(userData, 'settings.json')) === undefined)
    const isolationSecret = profileIsolationSecret(userData)
    // A proxy the start names outranks the computer's setting in Chromium (a session set to `{ mode: 'system' }` reads the computer's instead): it is the base the mirror composes over, read once.
    const startProxy = startedWithProxy()
    // Set below, once the sessions it asks exist; until then, and wherever the system's settings cannot be copied, a session that follows the system is on its own config.
    let proxyMirror: ProxyMirror | undefined
    // The name relay while one runs; the controller sets the sessions that follow the system to its config and answers its listener's challenge.
    let nameRelay: NameRelayLink | undefined
    let relaySwitch: RelaySwitch | undefined
    // The Secure DNS choice, which names the provider the relay's lookups ask: read now, followed once the settings are.
    let secureDns = readSettingBeforeReady(join(userData, 'settings.json'), 'privacy.secureDns')
    const relayLookups = createProxiedLookup({ makeSession: (partition) => session.fromPartition(partition), secureDns: () => secureDns })
    setNameLookupForgetter(relayLookups.clear)
    // The fronts that carry a host on the integration path; `relayDirect` is read when a name is first carried, after it is defined.
    const integrationFronts = createIntegrationFronts({ systemAnswer: systemProxyFor, engineAnswer: systemProxyForEngineName, lookupDirect: async (host) => await relayDirect(host), onSignIn: (connectionBased) => { proxyMirror?.signIn(connectionBased) } })
    // What a script of Orivon's own is composed under: the name front's port, the router's sets and a developer run's names, none while the front does not listen.
    const nameRouting = createNameFeed({ router: NAME_ROUTER, frontPort: () => integrationFronts.nameFront()?.port, developerHosts: () => devEthNames().names })
    const bridgePriming = createBridgePriming({ net, answer: answerRouteChallenge, isBridge: (config) => proxyMirror?.isBridge(config) === true, gate: primingGate, primed: integrationFronts.bridgePrimed })
    const routes = createRouteService({
      integrationOpen: integrationFronts.tunnel,
      store,
      isolationSecret,
      onTunnelMoved: idleHost,
      savedProxy: readSettingBeforeReady(join(userData, 'settings.json'), 'network.route.proxy'),
      // A settings file that cannot be used counts as the whole browser being on the tunnel (Settings says why).
      savedEverywhere: heldToNym || everywhereBeforeReady(join(userData, 'settings.json')),
      savedKind,
      // The nodes follow the tunnel from the first call of a node host that starts with the browser, as the person last said, not after the settings are followed.
      savedNodes: readSettingBeforeReady(join(userData, 'settings.json'), 'network.tunnel.nodes'),
      nym: createNym(readSettingBeforeReady(join(userData, 'settings.json'), 'network.nym.privacy'), heldToNym || readSettingBeforeReady(join(userData, 'settings.json'), 'network.nym.enabled')),
      // Asked only when the list of tunnel settings cannot be read; the broker exists by then.
      installed: () => [...new Set([...(ctx.broker?.app.registeredOriginsSync() ?? []), ...(ctx.broker?.app.persistedAppsSync().map((installed) => installed.origin) ?? [])])],
      followRelay: (settings) => {
        secureDns = settings.get('privacy.secureDns')
        relaySwitch?.setEnabled(settings.get('privacy.resolveBehindProxy'))
        settings.onChange((change) => {
          if (change.key === 'privacy.resolveBehindProxy') relaySwitch?.setEnabled(settings.get('privacy.resolveBehindProxy'))
          else if (change.key === 'privacy.secureDns') { secureDns = settings.get('privacy.secureDns'); relayLookups.clear() }
        })
      },
      switchWorld: {
        isPinned: isOriginPinnedSync,
        isPersistable: isPersistableOrigin,
        removeSiteStorage: async (partition, origin) => { await siteSessions.removeStorage(partition, origin) },
        forgetKeptFiles: forgetKeptFilesInProfile,
        dropServiceWorkers: async (partition, origin) => { await (partition === undefined ? session.defaultSession : session.fromPartition(partition)).clearStorageData({ origin, storages: ['serviceworkers'] }) }
      },
      integrationBroker: () => ctx.broker,
      // A network node is what the registry says an integration is (its declared type); the person's setting for nodes decides the route of its host.
      nodeHost: (principal) => ctx.integrations?.entries().some((entry) => entry.principal === principal && entry.type === 'network-node') === true,
      systemProxyApplies: () => systemProxyAppliesNow(),
      onSystemProxyChange: (listener) => onSystemProxyAppliesChanged(listener, nodeRouteDecidedBySystem),
      electron: {
        // An allowed Web3 site that runs where websites run is a website here: its tunnel, its session and its identity are a website's.
        isApp: hasOwnPartition,
        broker: () => ctx.broker,
        sessionFor: (partition) => session.fromPartition(partition),
        defaultSession: () => session.defaultSession,
        setAppProxy: async (config) => { await app.setProxy(config) },
        ownProxy: hasOwnProxy,
        followsSystem,
        deadEnd: deadEndRule,
        systemConfig: () => proxyMirror?.config() ?? startProxy ?? { mode: 'system' },
        composedConfig: () => proxyMirror?.composedConfig(),
        bridge: { is: (config) => proxyMirror?.isBridge(config) === true, current: () => proxyMirror?.bridgeConfig(), around: async (made, config, change) => { await bridgePriming.around(made as Session, config, change) } },
        ...(startProxy === undefined ? {} : { startProxy }),
        relay: () => nameRelay,
        nameFront: integrationFronts.nameFrontCredentials,
        bridgeFront: integrationFronts.bridgeCredentials,
        embedPartition: embedPartitionFor,
        allContents: () => webContents.getAllWebContents(),
        onContentsCreated: (listener) => { app.on('web-contents-created', (_event, contents) => { listener(contents) }) },
        // Ahead of the sheet that asks the person about a proxy's challenge, which must not see this one. The verifier host's own challenge is answered by `HOST_LOGIN` and goes no further.
        onLogin: (listener) => { app.prependListener('login', (event, contents, details, info, callback) => { if (HOST_LOGIN.answer(contents, details, info, callback)) event.preventDefault(); else listener(event, info, callback) }) },
        appRoad: noteHostRoad
      }
    })
    // Every session guards its own main frame: a website that belongs in another session, or a routed one in a session that is not tunnelled, is never loaded there.
    let isTemporary: (target: object) => boolean = () => false
    const guarded = new WeakSet<Session>()
    // A session that follows the computer holds a name on the integration path that its script does not send to the name front, before any lookup.
    const signInHold = createSignInHold({ status: () => proxyMirror?.status() ?? { reason: 'starting' }, pathOf: (host) => NAME_ROUTER.pathOf(host) })
    const holdGuard = createNameHoldGuard<Session>(createNameFence({ pathOf: (host) => NAME_ROUTER.pathOf(host), developerHost: isDevEthName, tunnelOf: routes.controller.tunnelOf, routingOf: (config) => proxyMirror?.routingOf(config), isBridge: (config) => proxyMirror?.isBridge(config) === true, isRelay: (config) => nameRelay?.carries(config) === true, signedIn: signInHold.standing }), webRequestOwnerFor)
    // A name under a domain found for the proxy or a tunnel integration is looked up by that carrier alone.
    // A session whose proxy is being set, or was set by a call that outlasted the wait for it, is not the controller's to describe (the guard for names the verifier serves reads it the same way).
    const foundFence = createFoundDomainFence<Session>({ ...foundDomainReading(routes), ownerOf: webRequestOwnerFor })
    const guardLoads = (target: Session): void => {
      if (guarded.has(target)) return
      guarded.add(target)
      webRequestOwnerFor(target).onBeforeRequest(-2, { urls: ['http://*/*', 'https://*/*'], types: ['mainFrame'] }, () => true, (details, current) =>
        details.resourceType !== 'mainFrame' ? current : mainFrameGuardAnswer(() => mustLeaveSession(details.url, { shared: target === session.defaultSession, via: routes.controller.tunnelOf(target), temporary: isTemporary(target) }, hasOwnPartition, routes.hub.kindOf, details.webContentsId === undefined ? undefined : tabChoiceOfContents(details.webContentsId)), current))
      // Between the hold on a profile session that is not yet pointed (-1) and the guard for names the verifier serves (-0.5), so a domain switched off is refused in the words of a domain switched off.
      foundFence.attach(target)
      holdGuard.attach(target)
    }
    // The guards first: a session the controller fails to take over still holds a name on the integration path and a name under a found domain.
    adopt = (made) => { holdNewSession(made); guardLoads(made); routes.controller.adopt(made) }
    for (const earlier of created.splice(0)) adopt(earlier as Session)
    // The default session is the shared identity's, and is stopped before anything else is done while the whole browser is on the tunnel.
    adopt(session.defaultSession)
    routes.controller.startShared()
    // A network service that starts anew starts every session, and the requests made with no session, on the launch's own proxy: each is set again to what it was last set to,
    // and a session set to the bridge is given its sign-in again, which the new service forgot; the request that does so is let through the hold that waits for these very settings.
    letThroughNetworkServiceHold(isPrimingRequest)
    reapplyToSessionsAfterNetworkServiceRestart('proxy', async (made) => {
      const config = lastProxyConfig<RouteProxyConfig>(made)
      if (config !== undefined) await bridgePriming.around(made, config, async () => { await trackProxySet(made, async () => { await made.setProxy(config) }, undefined, config) })
    }, true)
    reapplyAfterNetworkServiceRestart('proxy of the requests with no session', () => {
      routes.controller.resendAppRequests().catch((error: unknown) => { console.error('[route] could not set the runtime\'s own requests again after the network service restarted:', error) })
      return undefined
    })
    // A session that follows the system would send a name on the integration path to the system's proxy or its DNS unless its setting is one of Orivon's own listeners: this cancels such a request before it is sent.
    forEachWebsiteSession((target) => {
      webRequestOwnerFor(target).onBeforeRequest(VERIFIER_NAME_GUARD_ORDER, verifierNameFilter(), namesVerifierHost, verifierNameGuard(guardOfSession(target, routes.controller.tunnelOf, undefined, signInHold.holdsUrl)))
    })

    // The question session (T20) never follows the tunnel and stays on Chromium's own answer (the start's proxy where the start names one); the mirror's session carries Orivon's own direct requests; the check session tries a copy first.
    const systemSessions = createSystemSessions({ makeSession: (partition) => session.fromPartition(partition), startProxy, follow: async (made) => { await routes.controller.mirrorSystem(made) } })
    const { proxy: systemProxySession, mirror: systemMirrorSession, check: systemCheckSession } = systemSessions
    // Ordinary hosts only: a name on the integration path is asked of no session.
    setSystemProxyProbe(async (url) => await systemProxySession().resolveProxy(url))
    // Made now, so that the first question finds its proxy set; and asked once, so that the answer a network node's route reads is not the unknown one for long.
    systemProxySession()
    systemProxyAppliesNow()
    const mirror = createProxyMirror({
      ...settingsReader(process.platform, process.env, startProxy, systemRead),
      ...(startProxy === undefined ? {} : { fallback: startProxy }),
      held: heldToNym,
      // The text of the script the system names is fetched direct by a session of its own; the system's session is made to read it again when the text changed.
      fetchScript: createPacFetch(() => session.fromPartition('orivon-pac-fetch')),
      reloadSystem: async () => { await systemProxySession().forceReloadProxyConfig() },
      systemAnswer: async (url) => await systemProxySession().resolveProxy(url),
      check: { set: async (config) => { await systemCheckSession().setProxy(config) }, answer: async (url) => await systemCheckSession().resolveProxy(url) },
      // The mirror says so when a pass's inputs moved (the settings, a script's text, the router's lists, the probe), when Chromium's own answers moved, and when it applies a config: the answer a network node's host leaves by is asked again then, not when something next
      // reads it, and once more after the answer's age whatever the first says, since Chromium's own session may not have read the change yet. A pass that saw nothing move says nothing.
      changed: () => { systemProxyChanged() },
      apply: async () => { systemProxyChanged(); return await routes.controller.systemChanged() },
      routing: nameRouting, environment: process.env,
      bridgePort: () => integrationFronts.bridge()?.port, developerHosts: () => devEthNames().names,
      launchMapped: () => launchMappedHosts(app.commandLine.getSwitchValue('host-resolver-rules'))
    })
    proxyMirror = mirror
    setMirrorStatusSource(() => ({ ...proxyMirror?.status() as MirrorStatus, sessions: routes.controller.sessionKinds(), bridge: integrationFronts.bridgeReading() }))
    // A name the front carries is the front's own listener, not a proxy that would see it; the guard for names the verifier serves accepts exactly that answer.
    setNameFrontAnswer(() => { const port = integrationFronts.nameFront()?.port; return port === undefined ? undefined : frontAnswerOf(port) })
    // The same for a session set to the bridge, which hands a name on the integration path to the name chain.
    setBridgeAnswer(() => { const port = integrationFronts.bridge()?.port; return port === undefined ? undefined : frontAnswerOf(port) })
    // And for a session set to the name relay's listener, which opens a host on the integration path through the same opener.
    setRelayAnswer(() => { const port = nameRelay?.port(); return port === undefined ? undefined : frontAnswerOf(port) })
    // And for a session set to one of Orivon's route fronts (a tunnel's, an app's, a website's), which opens such a host through the name router or refuses it.
    setOwnFrontAnswer((answer) => {
      const port = /^PROXY 127\.0\.0\.1:(\d+)$/.exec(answer)?.[1]
      return port !== undefined && routes.controller.challengeCredentials({ isProxy: true, host: '127.0.0.1', port: Number(port) }) !== undefined
    })
    setSpellingNote(integrationFronts.noteSpelling)
    const siteRefusals = createSiteRefusals()
    setReplyNote(siteRefusals.note)
    // The first request of a session for a name on the integration path waits for its front's decision: Chromium stamps it before it connects. So does the shell's own read of one.
    installDecisionGate({ credentialsOfFront: routes.controller.challengeCredentials, refusalNoted: (host) => integrationFronts.nameReasonFor(host, 443) !== undefined, fronted: (session) => routes.controller.askRouteOf(session) !== undefined, defaultSession: () => session.defaultSession })
    // A change of the router composes the script again at once, and the sessions take it.
    NAME_ROUTER.onChange(() => { void proxyMirror?.refresh() }) // orivon:floating-ok -- refresh never rejects
    // A move, a switch, a revoke or an install changes who answers a name: what a session kept open for one is closed, so the next load asks the chain again.
    NAME_ROUTER.onRowsChange(() => { void routes.controller.closeConnections().catch((error: unknown) => { console.warn('[route] connections kept open could not be closed after a change of names:', error) }) }) // orivon:floating-ok -- the catch is the report
    const relayFailures = createRelayFailures()
    const refusalLog = createRefusalLog()
    const relayDirect = async (host: string): Promise<string[]> => await lookedUpDirect(async () => await systemMirrorSession().resolveHost(host))
    // A refusal is logged as a word, at most one line a minute for each; the listener counts its own, a pinned endpoint's are counted here.
    const logRefusal = (word: RefusalWord): void => {
      const line = refusalLog(word)
      if (line !== undefined) console.info(line)
    }
    const relay = createRelaySwitch({
      environment: process.env,
      heldToNym,
      listen: async (onClosed) => await startRelayListener({
        // The system's answer for the URL a connection is for: never put a name the verifier serves to a script of the system's, and failing on the states `settingsMayRunCode` names (`system-proxy.ts`).
        systemAnswer: systemProxyFor,
        engineAnswer: systemProxyForEngineName,
        lookup: relayLookups.lookup,
        drop: relayLookups.drop,
        lookupDirect: relayDirect,
        failures: relayFailures,
        onRefused: logRefusal,
        integration: integrationFronts.relay
      }, onClosed),
      callers: (on) => {
        installRelayCallers(on
          ? {
              lookup: createRelayLookup({ systemAnswer: systemProxyFor, lookup: relayLookups.lookup, lookupDirect: relayDirect }),
              systemAnswer: systemProxyFor,
              onRefused: (word) => { relayFailures.tally(word); logRefusal(word) }
            }
          : undefined)
      },
      holdResolver,
      sessionsChanged: async () => await routes.controller.systemChanged(),
      confine: () => { routes.controller.relayChanged() },
      reloadPages: () => { routes.controller.reloadRelayed() },
      forgetLookups: async () => { await relayLookups.close() },
      mirrorConfig: () => proxyMirror?.copiedConfig() ?? startProxy ?? { mode: 'system' },
      mirrorStatus: () => proxyMirror?.status() ?? { source: 'none', mode: 'unknown', state: 'system', reason: 'starting' },
      deadEnd: deadEndRule,
      provider: () => providerFor(secureDns),
      refused: relayFailures.counts
    })
    relaySwitch = relay
    nameRelay = relay.link
    setNameRelayStatusSource(relay.status)
    setRelayReasonSource(relayFailures.reasonFor)
    setBridgeSheetSource({ reasonFor: (host, port) => integrationFronts.nameReasonFor(host, port) ?? integrationFronts.bridgeReasonFor(host, port) ?? siteRefusals.reasonFor(host, port), onBridge: routes.controller.onFront, goneTunnel: (session) => { const kind = routes.controller.tunnelOf(session); return kind === undefined || kind === 'held' ? undefined : routes.unavailableTunnel(kind) } })
    // Before the first read, so the first pass already finds the relay waiting for it.
    relay.setEnabled(readSettingBeforeReady(join(userData, 'settings.json'), 'privacy.resolveBehindProxy'))
    // Listening from the start, though no session is pointed at it yet.
    await integrationFronts.start().catch((error: unknown) => { console.error('[route]', error instanceof Error ? error.message : 'a front did not start') })
    installFrontEndpointsSeam({ name: integrationFronts.nameFront, bridge: integrationFronts.bridge, tunnel: async (origin) => await routes.hub.front(origin) })
    mirror.onPass((pass) => { relay.onPass(pass) })
    setDirectLookupSource(() => routes.everywhere() ? systemMirrorSession() : undefined)
    const tunnelFetch = createRequestFetch({ net, session: session.defaultSession, answer: answerRouteChallenge })
    const onIntegrationPath = (url: string): boolean => {
      try { return NAME_ROUTER.pathOf(new URL(url).hostname) === 'integration' } catch { return false }
    }
    const directFetch = createDirectFetch(net, systemMirrorSession(), answerChallengeOnly(() => nameRelay?.credentials))
    // A website with a tunnel of its own, or one a tab with a tunnel choice shows or is loading, is asked about (its app manifest, its files by the loader) in that tunnel's profile session, never the default one, which is direct while the whole browser is off the tunnel and may be the other tunnel when it is on.
    const siteTunnelled = (origin: string): boolean => {
      const profile = routes.hub.profileFor(origin)
      return (profile !== undefined && profile !== 'direct') || tabKindShowing(origin) !== undefined
    }
    const siteSession = async (origin: string): Promise<Session | undefined> => {
      if (!siteTunnelled(origin)) return undefined
      const routed = await lookupSessionFor(origin)
      // A website that belongs in a tunnel profile is never asked about from the default session instead.
      if (routed === undefined) throw new Error('the tunnel profile is not available, so this website is not asked about')
      return routed
    }
    const through = async (origin: string): Promise<typeof tunnelFetch | undefined> => {
      const routed = await siteSession(origin)
      return routed === undefined ? undefined : createRequestFetch({ net, session: routed, answer: answerRouteChallenge })
    }
    // The tunnel a lookup about `origin` leaves by: the one of a tab with a tunnel choice that shows it, else the website's own, else the browser's.
    const lookupKind = (origin: string | undefined): TunnelKind | undefined => origin === undefined ? routes.defaultKind() : tabKindShowing(origin) ?? routes.hub.kindOf(origin) ?? routes.defaultKind()
    const carriesFound = (record: FoundDomain, kind: TunnelKind | undefined): boolean => foundRefusal(record, kind, kind === undefined ? undefined : routes.tunnelSupplier(kind)) === undefined
    // A request made for a tab with a tunnel choice, with no page to ask about (the address bar's suggestions): in that tunnel's profile session, held on its route until it is pointed.
    const profileFetch = (kind: TunnelKind): typeof tunnelFetch => {
      const partition = profilePartition(kind, true)
      ensureSiteSession(partition, false)
      return createRequestFetch({ net, session: session.fromPartition(partition), answer: answerRouteChallenge })
    }
    setOwnRequests({ everywhere: routes.everywhere, isRouted: routes.hub.isRouted, tunnel: tunnelFetch, direct: directFetch, names: { carries: onIntegrationPath, signedIn: tunnelFetch }, directSession: systemMirrorSession, settled: routes.controller.sharedSettled, siteTunnelled, siteSession, through, profileFetch, nodeEndpoint: routes.nodeEndpoint, onNodeRouteMoved: routes.onNodeRouteMoved, foundFor: (host) => foundDomains()?.foundFor(host), carries: (origin, record, tunnel) => carriesFound(record, tunnel ?? lookupKind(origin)) })

    const siteSessions = createSiteSessions({
      controller: routes.controller,
      sessionFor: (partition) => session.fromPartition(partition) as SiteSession,
      prepare: (target, persistable, partition) => { prepareProfileSession(target as unknown as Session, partition, persistable) },
      wake: (target) => wakeProfileSession(target as unknown as Session),
      hold: holdSiteSession,
      fit: (target, profile, partition) => {
        announceWebsiteSession(target as Session, kindOfProfile(profile), partition)
        return mergeOf(target)
      }
    })
    // The verifier host reads whether a proxy applies once, when it starts, and fetches through the shared front when the whole browser is on the tunnel: it stops at once, with the local nodes, and starts again with the new setting when something asks for it, once the sessions follow.
    routes.hub.onChange((origin) => {
      if (origin === SHARED_ORIGIN) tunnelDefaultChanged()
    })
    setSiteRoutes({
      profileFor: routes.hub.profileFor,
      ...(heldToNym ? { heldTo: 'nym' as const } : {}),
      keepApart: (origin, profile) => { routes.store.keepApart(origin, profile) },
      sentLikeItsOwn: (partition, origin) => {
        const holder = partition === undefined ? session.defaultSession : session.fromPartition(partition)
        const here = routes.controller.tunnelOf(holder)
        const there = routes.hub.kindOf(origin)
        // A session keeps an address that needs no tunnel (a sign-in popup of a tunnelled site, a routed app's window) and one that needs its own; one that is not tunnelled, or goes through the other tunnel, never keeps an address that needs another.
        return there === undefined || here === 'held' || here === there
      }
    })
    // Sessions websites had of their own before the two profiles are cleared once; the person signs in again once.
    migrateLegacySites(routes.store, { clear: async (partition) => { await session.fromPartition(partition).clearData() } }).catch((error: unknown) => { console.error('[route] the migration to profiles failed:', error) })
    setSiteSessionEnsurer(siteSessions.ensure)
    setMadeSiteSessions(siteSessions.made)
    setReachRoute(routes.hub.routeFor)
    // An app's reach looks a name up with Node's own resolver unless it is routed, so a name under a found domain is refused before any lookup there unless the route is the domain's carrier.
    setReachFoundNames(foundNameJudge(routes))
    setReachIntegration({ through: (route, origin) => integrationFronts.reach.through(route, () => routes.hub.kindOf(origin), origin) })
    setRouteChallengeSource(routes.controller.challengeCredentials)
    setHostLoginCredentials(hostFrontCredentials({ nameFront: integrationFronts.nameFrontCredentials, bridge: integrationFronts.bridgeCredentials, sharedFront: routes.hub.credentialsForPort }))
    beforeAppSessionServes(async (appSession, origin) => {
      try {
        await routes.controller.appSessionRegistered(origin, appSession)
      } catch (error) {
        throw new AppNotReady('its tunnel could not start', 'Check the tunnel under Tunnels, then open it again.', { cause: error })
      }
    })
    const temporary = createTemporaryRoutes({
      isolationSecret,
      controller: routes.controller,
      targetOf: routes.targetOf,
      providerFor: routes.providerFor,
      sessionFor: (partition) => session.fromPartition(partition),
      announce: (target, tunnel) => { announceWebsiteSession(target as unknown as Session, tunnel) },
      liveContentsIn: (inside) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.session === inside).length,
      onContentsGone: (listener) => {
        app.on('web-contents-created', (_event, contents) => {
          // Read now: a destroyed contents no longer answers for its session.
          const own = contents.session
          contents.once('destroyed', () => { listener(own) })
        })
      }
    })
    isTemporary = temporary.owns
    // The sessions handed out are Electron's own (`sessionFor` above), so the casts only restore what the controller's narrow type hides.
    // A site open in a temporary session is looked up about through that session; an app's own session wins for an app.
    // A site a tab with a tunnel choice shows is looked up about through that tunnel's profile, ahead of the site's own entry: the page leaves by it.
    const tabSession = (origin: string): Session | undefined => {
      const kind = tabKindShowing(origin)
      if (kind === undefined) return undefined
      const partition = profilePartitionFor(kind, origin)
      ensureSiteSession(partition, false)
      return session.fromPartition(partition)
    }
    setLookupSessionSource(async (origin) => tabSession(origin) ?? await routes.controller.fetchSessionFor(origin) as Session | undefined
      ?? (temporary.count() === 0 ? undefined : temporarySessionShowing(webContents.getAllWebContents(), temporary.owns, origin) as Session | undefined))
    setLeavingRoutes({
      world: {
        isRouted: routes.hub.isRouted,
        isInstalledApp: hasOwnPartition,
        routedOriginOf: (partition) => {
          // A profile holds many websites, so a page with no web address in one cannot be said to be any of them.
          if (partition === undefined || siteProfileOf(partition) !== undefined) return undefined
          return routes.store.origins().find((origin) => partitionFor(origin) === partition)
        },
        servedOrigin
      },
      temporary,
      routeSwitch: routes.routeSwitch,
      kindOf: routes.hub.kindOf,
      defaultKind: routes.defaultKind
    })
    publishRoutes(ctx, routes)
    // Registered before the first read is awaited (`afterWindow`): a quit during it must not leave a pass that goes on to set sessions.
    app.once('will-quit', () => { proxyMirror?.stop(); relay.dispose().catch((error: unknown) => { console.error('[route] the name relay did not stop cleanly:', error instanceof Error ? error.message : 'unexpected error') }) })
    app.once('will-quit', () => {
      void Promise.all([routes.hub.dispose(), temporary.dispose(), deadEnd.close(), integrationFronts.dispose()]).catch((error: unknown) => { console.error('[route] stopping the fronts failed:', error) })
    })
    // The first read of the system's settings comes before the sessions are waited for, so whatever loads next (the person's extensions, the first page) finds the sessions copied and following it;
    // the first set of the system sessions waits for the stop its adoption gave it, so it is awaited too.
    const settle = async (): Promise<void> => { await mirror.start(); await relay.settled(); await routes.controller.settled(); await systemSessions.mirrorSet() }
    let settling: Promise<void> | undefined
    settleSessions = async () => { await (settling ??= settle()) }
    // Begun here and not once the window is drawn: the pass that adds the packages the build carries reads a name before the window, and a read of a name waits for its front's decision (`decision-gate-wiring.ts`),
    // which a session that does not follow the computer's setting yet cannot give. `afterWindow` awaits the same pass, so nothing loads before it ends.
    settleSessions().catch(() => {})
  },
  afterWindow: async () => {
    await settleSessions?.()
  }
}
