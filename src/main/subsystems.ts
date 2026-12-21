// THE APPEND POINT.
//
// Adding a subsystem is two lines: an import above, and one entry in the array
// below. Nothing else in src/main/ changes -- WITH ONE EXCEPTION: where your
// entry goes in the array, if your subsystem reads ctx.broker.
//
// ctx.broker AND ctx.loader ARE ORDER-DEPENDENT, the same way. runAfterReady
// (registry.ts) runs this array in order, then, once that has ended, runAfterWindow starts the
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
import { signInIdentitySubsystem } from './shell/sign-in-identity-headers.js'
import { extensionsSubsystem } from './extensions/extensions-subsystem.js'
import { routeSubsystem } from './route/route-subsystem.js'
import { brokerIpcSubsystem } from '../broker/transport/ipc.js'
import { devGrantSubsystem } from './dev/dev-grant.js'
import { requestGrantSubsystem } from './consent/request-grant-subsystem.js'
import { embedSubsystem } from './embed/embed-subsystem.js'
import { childrenSubsystem } from './children/children-subsystem.js'
import { loaderSubsystem } from '../loader/subsystem.js'
import { localNodePortGateSubsystem } from './sessions/local-node-port-gate.js'
import { ownListenerMediaGateSubsystem } from './sessions/own-listener-media-gate.js'
import { appFilesByUrlSubsystem } from './sessions/app-files-by-url.js'
import { appInstallSubsystem } from './install/app-install-subsystem.js'
import { manifestHintSubsystem } from './install/manifest-hint.js'
import { telemetrySubsystem } from '../telemetry/runner.js'
import { pagesSubsystem } from './pages/pages-subsystem.js'
import { diagnosticsSubsystem } from './diagnostics/diagnostics-runner.js'
import { networkServiceSubsystem } from './sessions/network-service-runner.js'
import { verifierNetworkServiceSubsystem } from './verifier/network-service-reapply.js'
import { storageCarrySubsystem } from './storage-carry/install-storage-carry.js'
import { websiteWorkersSubsystem } from './sessions/website-workers-subsystem.js'
import { bareSubsystem } from './bare/bare-lanes.js'

export const subsystems: Subsystem[] = [
  diagnosticsSubsystem, // native crash dumps, collected here and never uploaded -> src/main/diagnostics/. Reads neither ctx.broker nor ctx.loader.
  // Listed first, ahead of everything else here: its beforeReady attaches
  // a listener that must exist before Electron can create ANY session,
  // including one a later entry's own beforeReady might trigger. Reads
  // neither ctx.broker nor ctx.loader, so it has no ordering constraint
  // from either of those -- only this one, self-imposed.
  networkServiceSubsystem, // sends the settings Chromium's network service starts without to every session again, and holds requests until then -> src/main/sessions/network-service-runner.ts. Listed ahead of the other subsystems so it hears of every session. Reads neither ctx.broker nor ctx.loader.
  permissionGateSubsystem, // security -> src/main/permission-gate.ts
  // Cancels every request to a port a local node holds, in every session -> src/main/sessions/local-node-port-gate.ts. Its beforeReady also listens for sessions as they are created, so it sits beside the permission gate. Reads neither ctx.broker nor ctx.loader.
  localNodePortGateSubsystem,
  // Publishes ctx.senderAttributed -> src/main/sessions/session-attribution.ts.
  // Reads neither ctx.broker nor ctx.loader (its closure reads ctx.broker
  // lazily, once a real request needs it), but must stay ABOVE
  // brokerIpcSubsystem: that subsystem reads ctx.senderAttributed itself.
  sessionAttributionSubsystem,
  // Where documents opened from this computer run, and what a session answers `file:` with -> src/main/local-files/. Reads ctx.broker only when a request arrives.
  localFilesSubsystem,
  verifierSubsystem, // .eth names: resolver rules, certificate check, verifier host -> src/main/verifier/. Reads neither ctx.broker nor ctx.loader.
  verifierNetworkServiceSubsystem, // sends the certificate check and a restart of the verifier host again when Chromium's network service restarts -> src/main/verifier/network-service-reapply.ts. Reads neither ctx.broker nor ctx.loader.
  signInIdentitySubsystem, // Firefox request headers on Google's sign-in hosts -> src/main/shell/sign-in-identity-headers.ts. Reads neither ctx.broker nor ctx.loader.
  // The network route an app can have: its store, fronts and Chromium sessions -> src/main/route/. Critical. Publishes ctx.routes, which brokerIpcSubsystem reads -- must stay above it. Reads ctx.broker only when a route changes. Listed ahead of the extensions on purpose: with the whole browser on the tunnel, the default session is stopped and pointed at the front before the first extension loads into it.
  routeSubsystem,
  // extensions -> src/main/extensions/. Listed here, before anything else
  // touches session.defaultSession (extensions/README.md's Design notes).
  // Reads neither ctx.broker nor ctx.loader.
  extensionsSubsystem,
  brokerIpcSubsystem, // build step 2: broker -> src/broker/. Writes ctx.broker -- anything reading it must be listed below this line. Reads ctx.senderAttributed -- must stay below sessionAttributionSubsystem.
  devGrantSubsystem, // dev-only grant hook, e2e builds only -> src/main/dev/dev-grant.ts. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  requestGrantSubsystem, // app.requestGrant's mechanism -> src/main/consent/request-grant.ts. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  embedSubsystem, // ADR-0039: pages an app shows inside itself -> src/main/embed/. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  childrenSubsystem, // ADR-0046: the hidden child host each app's spawn/fork/thread runs in -> src/main/children/. Reads ctx.broker -- must stay below brokerIpcSubsystem.
  // The workers a website left are removed, and the worker scripts the shell did not serve are refused, before an app runs where websites run -> src/main/sessions/website-workers-subsystem.ts. Must stay above loaderSubsystem: it restores the pinned apps at start-up, and each is prepared by this subsystem's preparer. Reads ctx.routes -- must stay below routeSubsystem. Reads neither ctx.broker nor ctx.loader.
  websiteWorkersSubsystem,
  // build step 3: shim      -> @orivon/shim, a package
  loaderSubsystem, // build step 4: loader -> src/loader/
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
  // nostr -> src/nostr/, parked: an idea, not a build step
  telemetrySubsystem, // build step 8: telemetry -> src/telemetry/
  bareSubsystem, // the Bare worker host: a listed app's or a loopback page's worker, as a process -> src/main/bare/. Reads ctx.broker and ctx.routes and shares the page tracker of childrenSubsystem -- must stay below brokerIpcSubsystem, routeSubsystem and childrenSubsystem.
  pagesSubsystem // the shell's own pages: their scheme and session -> src/main/pages/. Reads neither ctx.broker nor ctx.loader.
]
