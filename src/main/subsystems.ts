// THE APPEND POINT.
//
// Adding a subsystem is two lines: an import above, and one entry in the array
// below. Nothing else in src/main/ changes -- WITH ONE EXCEPTION: where your
// entry goes in the array, if your subsystem reads ctx.broker.
//
// ctx.broker AND ctx.loader ARE ORDER-DEPENDENT, the same way. runAfterReady
// (subsystem-run.ts) runs this array in order, then, once that has ended, runAfterWindow starts the
// afterWindow hooks of the same array in the same order; brokerIpcSubsystem is
// the only entry that writes ctx.broker, loaderSubsystem the only one that writes
// ctx.loader. List your entry AFTER whichever one you need to read -- before
// it, you get `undefined`, silently, with no merge conflict and no compile
// error. Read the published value; never build your own Broker or Loader
// (registry.ts's own doc on each says why a second one is a real hazard, not
// a style preference).
//
// DO NOT ADD LOGIC TO THIS FILE OTHERWISE. No conditionals, no environment
// checks, no ordering cleverness beyond the one rule above -- those
// reintroduce exactly the merge conflicts the registry exists to remove,
// because two streams editing the same conditional is a conflict while two
// streams appending to a list is not. If a subsystem needs conditional
// behaviour, that belongs inside the subsystem.
//
// Which stream owns which entry: docs/development/parallel-work.md.
import type { Subsystem } from './registry.js'
import { permissionGateSubsystem } from './sessions/permission-gate.js'
import { sessionAttributionSubsystem } from './sessions/session-attribution.js'
import { localFilesSubsystem } from './local-files/local-files-subsystem.js'
import { verifierSubsystem } from './verifier/verifier-subsystem.js'
import { nameOutcomeSubsystem } from './verifier/name-outcome-subsystem.js'
import { nameRouterSubsystem } from './verifier/name-router-subsystem.js'
import { foundDomainsSubsystem } from './route/tunnel-domains-subsystem.js'
import { pendingSeedSubsystem } from './preinstalled/pending-seed.js'
import { signInIdentitySubsystem } from './shell/sign-in-identity-headers.js'
import { extensionsSubsystem } from './extensions/extensions-subsystem.js'
import { routeSubsystem } from './route/route-subsystem.js'
import { foundDiscoverySubsystem } from './route/found-discovery-subsystem.js'
import { standardsSubsystem } from './standards/standards-subsystem.js'
import { brokerIpcSubsystem } from '../broker/transport/ipc-subsystem.js'
import { devGrantSubsystem } from './dev/dev-grant.js'
import { requestGrantSubsystem } from './consent/request-grant-subsystem.js'
import { codeGrantSubsystem } from './consent/code-grant-subsystem.js'
import { embedSubsystem } from './embed/embed-subsystem.js'
import { childrenSubsystem } from './children/children-subsystem.js'
import { loaderSubsystem } from '../loader/subsystem.js'
import { librariesSubsystem } from './libraries/libraries-subsystem.js'
import { gatewaysSubsystem } from './integrations/gateways-subsystem.js'
import { integrationsSubsystem } from './integrations/integrations-subsystem.js'
import { integrationHostSubsystem } from './integration-host/integration-host-subsystem.js'
import { thirdPartyTunnelSubsystem } from './integrations/third-party-tunnel-subsystem.js'
import { dashboardSubsystem } from './newtab/dashboard-subsystem.js'
import { integrationInstallSubsystem } from './install/integration-install-subsystem.js'
import { revocationSubsystem } from './integrations/revocation-subsystem.js'
import { catalogueSubsystem } from './integrations/catalogue-subsystem.js'
import { onTheFlySubsystem } from './integrations/on-the-fly-subsystem.js'
import { localNodePortGateSubsystem } from './sessions/local-node-port-gate.js'
import { ownNodeGateSubsystem } from './sessions/own-node-gate.js'
import { ownListenerMediaGateSubsystem } from './sessions/own-listener-media-gate.js'
import { appFilesByUrlSubsystem } from './sessions/app-files-by-url.js'
import { appInstallSubsystem } from './install/app-install-subsystem.js'
import { manifestHintSubsystem } from './install/manifest-hint.js'
import { telemetrySubsystem } from '../telemetry/runner.js'
import { pagesSubsystem } from './pages/pages-subsystem.js'
import { diagnosticsSubsystem } from './diagnostics/diagnostics-runner.js'
import { walletSubsystem } from './wallet/wallet-subsystem.js'
import { paymentsSubsystem } from './payments/payments-subsystem.js'
import { networkServiceSubsystem } from './sessions/network-service-runner.js'
import { verifierNetworkServiceSubsystem } from './verifier/network-service-reapply.js'
import { storageCarrySubsystem } from './storage-carry/install-storage-carry.js'
import { websiteWorkersSubsystem } from './sessions/website-workers-subsystem.js'
import { bareSubsystem } from './bare/bare-lanes.js'
import { browserReadsSubsystem } from './browser-reads/browser-reads-subsystem.js'

export const subsystems: Subsystem[] = [
  diagnosticsSubsystem, // native crash dumps, collected here and never uploaded -> src/main/diagnostics/. Reads neither ctx.broker nor ctx.loader.
  // Listed first, ahead of everything else here: its beforeReady attaches
  // a listener that must exist before Electron can create ANY session,
  // including one a later entry's own beforeReady might trigger. Reads
  // neither ctx.broker nor ctx.loader, so it has no ordering constraint
  // from either of those -- only this one, self-imposed.
  networkServiceSubsystem, // sends the settings Chromium's network service starts without to every session again, and holds requests until then -> src/main/sessions/network-service-runner.ts. Listed ahead of the other subsystems so it hears of every session. Reads neither ctx.broker nor ctx.loader.
  // The registry of integrations: built-ins and installed ones, and what the person accepted for each -> src/main/integrations/. Publishes ctx.integrations. Reads neither ctx.broker nor ctx.loader. Listed this high on purpose, with the name router's feed below it: every subsystem after them, the route first, reads a name router that has its table.
  integrationsSubsystem,
  // The domains a proxy or a tunnel integration is found to resolve, kept across runs -> src/main/route/. Reads ctx.integrations -- must stay below integrationsSubsystem, and above nameRouterSubsystem, which feeds the router from it. Reads neither ctx.broker nor ctx.loader.
  foundDomainsSubsystem,
  // The namespaces of the name resolvers the build lists are closed to the router from its first table, before any packet has been read or added -> src/main/preinstalled/. Reads ctx.integrations -- must stay below integrationsSubsystem, and above nameRouterSubsystem, whose first feed reads what it lists. Reads neither ctx.broker nor ctx.loader.
  pendingSeedSubsystem,
  // The name router and the address schemes' claims follow the registry of integrations; a registry that cannot be read closes the router -> src/main/verifier/. Reads ctx.integrations -- must stay below integrationsSubsystem, and above every subsystem that applies a route, starts the verifier host or serves an app allowed before a restart again: each reads which path a name takes.
  nameRouterSubsystem,
  // The web hosts that serve names, in force while their resolver's row is on and the person accepted them -> src/main/integrations/. Reads ctx.integrations -- must stay below integrationsSubsystem, and above every window: a tab restored at start maps its saved addresses by this table. Reads neither ctx.broker nor ctx.loader.
  gatewaysSubsystem,
  permissionGateSubsystem, // security -> src/main/permission-gate.ts
  // Cancels, in every session the web-request owner covers, every request to a loopback port a local node, the verifier, a route front or an integration's listener holds -> src/main/sessions/local-node-port-gate.ts. Its beforeReady also listens for sessions as they are created, so it sits beside the permission gate. Reads ctx.broker and ctx.routes only when a request arrives, so no order follows from either, and ctx.loader never.
  localNodePortGateSubsystem,
  // The same for the node the person named, when it is on this computer or a home network -> src/main/sessions/own-node-gate.ts. Reads neither ctx.broker nor ctx.loader.
  ownNodeGateSubsystem,
  // Publishes ctx.senderAttributed -> src/main/sessions/session-attribution.ts.
  // Reads neither ctx.broker nor ctx.loader (its closure reads ctx.broker
  // lazily, once a real request needs it), but must stay ABOVE
  // brokerIpcSubsystem: that subsystem reads ctx.senderAttributed itself.
  sessionAttributionSubsystem,
  // Where documents opened from this computer run, and what a session answers `file:` with -> src/main/local-files/. Reads ctx.broker only when a request arrives.
  localFilesSubsystem,
  verifierSubsystem, // .eth names: resolver rules, certificate check, verifier host -> src/main/verifier/. Reads ctx.integrations; reads ctx.broker only when a port is chosen, for the ports each integration listens on (a registry or broker not up holds none), and never ctx.loader.
  verifierNetworkServiceSubsystem, // sends the certificate check and a restart of the verifier host again when Chromium's network service restarts -> src/main/verifier/network-service-reapply.ts. Reads neither ctx.broker nor ctx.loader.
  nameOutcomeSubsystem, // gives the fronts the verifier host's answer for a name once the verifier is up -> src/main/verifier/name-outcome-subsystem.ts. Reads neither ctx.broker nor ctx.loader -- must stay below verifierSubsystem and above routeSubsystem, whose fronts ask.
  signInIdentitySubsystem, // Firefox request headers on Google's sign-in hosts -> src/main/shell/sign-in-identity-headers.ts. Reads neither ctx.broker nor ctx.loader.
  // The network route an app can have: its store, fronts and Chromium sessions -> src/main/route/. Critical. Publishes ctx.routes, which brokerIpcSubsystem reads -- must stay above it. Reads ctx.broker only when a route changes. Listed ahead of the extensions on purpose: with the whole browser on the tunnel, the default session is stopped and pointed at the front before the first extension loads into it.
  routeSubsystem,
  // The domains a proxy or a tunnel integration is found to resolve, recorded from the pages a tab on it loads -> src/main/route/. Reads ctx.routes AND the record foundDomainsSubsystem opens -- must stay below both. Reads neither ctx.broker nor ctx.loader.
  foundDiscoverySubsystem,
  // The standards: the live registry checked against the pins of the official modules, the router, tracker and providers -> src/main/standards/. Critical. Publishes ctx.standards, for the broker to be given -- must stay above brokerIpcSubsystem. Reads neither ctx.broker nor ctx.loader.
  standardsSubsystem,
  // extensions -> src/main/extensions/. Listed here, before anything else
  // touches session.defaultSession (extensions/README.md's Design notes).
  // Reads neither ctx.broker nor ctx.loader.
  extensionsSubsystem,
  brokerIpcSubsystem, // build step 2: broker -> src/broker/. Writes ctx.broker -- anything reading it must be listed below this line. Reads ctx.senderAttributed -- must stay below sessionAttributionSubsystem. Reads ctx.integrations once, as it builds the broker, to end a listener whose port an integration is later installed to declare -- must stay below integrationsSubsystem: built above it, the broker would never hear of a port that becomes held.
  devGrantSubsystem, // dev-only grant hook, e2e builds only -> src/main/dev/dev-grant.ts. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  requestGrantSubsystem, // app.requestGrant's mechanism -> src/main/consent/request-grant.ts. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  codeGrantSubsystem, // orivon.use's question -> src/main/consent/. Publishes ctx.askCodeGrant. Reads ctx.broker AND ctx.standards -- must stay below brokerIpcSubsystem and standardsSubsystem.
  embedSubsystem, // ADR-0039: pages an app shows inside itself -> src/main/embed/. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  childrenSubsystem, // ADR-0046: the hidden child host each app's spawn/fork/thread runs in -> src/main/children/. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  // The workers a website left are removed, and the worker scripts the shell did not serve are refused, before an app runs where websites run -> src/main/sessions/website-workers-subsystem.ts. Must stay above loaderSubsystem: it restores the pinned apps at start-up, and each is prepared by this subsystem's preparer. Reads ctx.routes -- must stay below routeSubsystem. Reads neither ctx.broker nor ctx.loader.
  websiteWorkersSubsystem,
  // build step 3: shim      -> @orivon/shim, a package
  librariesSubsystem, // the shared copies of libraries a pinned site's declared modules are served from -> src/main/libraries/. Publishes ctx.libraries, which loaderSubsystem reads -- must stay above it. Starts none in a private session.
  loaderSubsystem, // build step 4: loader -> src/loader/
  integrationHostSubsystem, // the sealed hosts the installed integrations run in, started on demand and ended before an integration is removed -> src/main/integration-host/. Publishes ctx.integrationHost. Reads ctx.integrations, ctx.routes AND ctx.standards (the functions of the codes a component provides) -- must stay below all three, and above integrationInstallSubsystem.
  thirdPartyTunnelSubsystem, // the active tunnel integration, handed to the routes, and the check on `network.route.kind` = `integration` -> src/main/integrations/. Reads ctx.routes, ctx.integrations AND ctx.integrationHost -- must stay below all three.
  dashboardSubsystem, // what a fresh tab opens: Orivon's new tab or the dashboard the person chose -> src/main/newtab/. Publishes ctx.dashboard. Reads ctx.integrations, ctx.routes AND ctx.broker -- must stay below all three and below integrationHostSubsystem.
  integrationInstallSubsystem, // adding and removing the integrations a site offers -> src/main/install/. Publishes ctx.integrationInstall. Reads ctx.broker, ctx.loader, ctx.standards AND ctx.integrations -- must stay below all four.
  onTheFlySubsystem, // the integrations a site runs for itself alone, ended with its last page -> src/main/integrations/. Publishes ctx.onTheFly. Reads ctx.integrations, ctx.loader, ctx.broker, ctx.standards AND ctx.integrationHost, and the page tracker childrenSubsystem feeds -- must stay below all of them.
  revocationSubsystem, // the daily fetch of the list that switches integrations off -> src/main/integrations/. Reads ctx.integrations AND ctx.standards -- must stay below both. Fetches nothing in a private session.
  catalogueSubsystem, // the catalogue feeds and who provides what -> src/main/integrations/. Publishes ctx.catalogue. Reads ctx.integrations, ctx.standards AND ctx.broker -- must stay below integrationsSubsystem and codeGrantSubsystem's dependencies.
  walletSubsystem, // the built-in wallet: this profile's keystore and its first Account, made when the profile first starts -> src/main/wallet/. Reads neither ctx.broker nor ctx.loader; listed below brokerIpcSubsystem for the packages that sign through it. Makes nothing in a private session, which signs only from the keystore it was lent.
  paymentsSubsystem, // the facilitators a payment is planned over, what the person holds and the executors of a confirmed route -> src/main/payments/. Reads ctx.integrations, ctx.standards AND the wallet's readers, each when a payment asks, so it has no ordering constraint. Offers no route in a private session.
  appInstallSubsystem, // queue item S4-4: install-time consent -> src/main/app-install.ts. Reads ctx.broker AND ctx.loader -- must stay below both brokerIpcSubsystem and loaderSubsystem.
  // S4-2: the discovery trigger -> src/main/manifest-hint.ts. Reads BOTH
  // ctx.broker and ctx.loader, and must stay below appInstallSubsystem too:
  // it is the production caller of the install path, so ctx.installApp has
  // to be published before its first hint can arrive.
  manifestHintSubsystem,
  ownListenerMediaGateSubsystem, // ADR-0069: the loopback ports a listen-granted page may load media from -> src/main/sessions/. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  appFilesByUrlSubsystem, // ADR-0070: an app's page shows its own files at /orivon/app/<path> -> src/main/sessions/. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  storageCarrySubsystem, // what an app stored in its own partition before it moved to the session websites run in, carried over once at its first page -> src/main/storage-carry/. Reads neither ctx.broker nor ctx.loader.
  // build step 7: trust     -> src/trust/
  // nostr -> src/wallet/nostr/: NIP-07 mapping only; window.nostr is answered by src/main/wallet/compat-nostr.ts through the compat slot
  telemetrySubsystem, // build step 8: telemetry -> src/telemetry/
  browserReadsSubsystem, // what a page granted `integrations.list` or `install.id` reads of the browser: the installed packages and this computer's id for the site -> src/main/browser-reads/. Publishes ctx.installedIntegrations and ctx.clientId. Reads ctx.integrations, ctx.integrationInstall and the telemetry's install ID, each when a page asks, so it has no ordering constraint.
  bareSubsystem, // the Bare worker host: a listed app's or a loopback page's worker, as a process -> src/main/bare/. Reads ctx.broker and ctx.routes and shares the page tracker of childrenSubsystem -- must stay below brokerIpcSubsystem, routeSubsystem and childrenSubsystem.
  pagesSubsystem // the shell's own pages: their scheme and session -> src/main/pages/. Reads neither ctx.broker nor ctx.loader.
]
