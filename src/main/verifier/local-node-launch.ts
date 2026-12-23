// What a local node needs from Electron, in one place: the utility process it
// is forked as, where its files are, the system's proxy, and its data directory.
// A node's own subsystem (local-node-subsystem.ts) says only which kind it is,
// which port it listens on and when a test build serves it otherwise.

import { join } from 'node:path'
import { app } from 'electron'
import type { NodeIdentity } from '../../protocols/local-node/kind.js'
import { envName } from '../../protocols/local-node/protocol.js'
import { signInForNode } from '../auth/proxy-sign-in-state.js'
import { hostForker } from '../diagnostics/host-fork.js'
import { LocalNodeController } from './local-node-controller.js'
import { locateArtifact } from './local-node-artifact.js'
import type { LocalNodeManifest } from './local-node-artifact.js'
import { DEFAULT_ENDPOINTS } from './endpoints.js'
import { onOwnNodeRouteMoved, ownNodeEndpoint, ownRequestsTunnelled } from '../route/own-requests.js'
import { onSystemProxyMoved, systemUsesProxy, systemWayTo } from '../route/system-ways.js'
import { nodesRunThroughTunnel } from './node-route.js'
import { nodeClockLead, onNodeClockLead } from './node-clock.js'

export interface LocalNodeSpec {
  readonly kind: NodeIdentity
  readonly manifest: LocalNodeManifest
  /** The loopback port the node's API listens on; the same until its port is taken. */
  readonly apiPort: () => number
  /** The node could not bind its port: choose another for the next start, and tell whoever fixed the old one in place. */
  readonly apiPortTaken: () => void
  /** Why the node must not start in this build, in words, or undefined. */
  readonly disabled?: () => string | undefined
  /** What the person chose that the node's arguments follow, read at each start. */
  readonly options?: () => Readonly<Record<string, string>>
}

/** Chromium's own proxy switches, which it follows before the system's settings; the session that asks the system does not see them. */
const PROXY_SWITCHES = ['proxy-server', 'proxy-pac-url', 'proxy-auto-detect'] as const
const proxyOnCommandLine = (): boolean => !ownRequestsTunnelled() && PROXY_SWITCHES.some((name) => app.commandLine.hasSwitch(name))

/** The controller of a node, stopped when the app quits. The process is forked the first time something asks for the node. */
export function createLocalNodeController (spec: LocalNodeSpec): LocalNodeController {
  const made = new LocalNodeController({
    kind: spec.kind,
    fork: hostForker({ module: join(__dirname, 'local-node-host.js'), serviceName: `Orivon ${spec.kind.noun}`, prefix: `[${spec.kind.name}]`, unlimited: process.env[envName(spec.kind.name, 'LOG')] === '1' }),
    artifact: async () => await locateArtifact({ env: process.env, packaged: app.isPackaged, resourcesPath: process.resourcesPath, sourceRoot: app.getAppPath() }, spec.manifest, spec.kind),
    // A node that dials around a proxy would show a person's address to its peers that the proxy was set to hide (T20), so it goes the way the
    // system sends each connection. The question is put to the session that follows the system alone, never to the default one, which answers
    // with the tunnel's front while the whole browser is on it: a node beside that tunnel still goes through a proxy the system sets.
    proxy: {
      applies: async () => proxyOnCommandLine() || await systemUsesProxy(),
      wayTo: async (host, port) => await systemWayTo(host, port, proxyOnCommandLine() ? async (url) => await app.resolveProxy(url) : undefined),
      signIn: signInForNode,
      onMoved: onSystemProxyMoved
    },
    route: { required: nodesRunThroughTunnel, endpoint: async () => await ownNodeEndpoint(spec.kind.name), onMoved: onOwnNodeRouteMoved },
    ...(spec.disabled === undefined ? {} : { disabled: spec.disabled }),
    ...(spec.options === undefined ? {} : { options: spec.options }),
    apiPort: spec.apiPort,
    dataDir: () => join(app.getPath('userData'), spec.kind.name),
    // Test builds never run a node (their `disabled` says so), so the verifier's test seam has nothing to override here.
    dohEndpoints: DEFAULT_ENDPOINTS.dnsOverHttps,
    files: spec.manifest.files,
    apiPortTaken: spec.apiPortTaken,
    componentName: spec.manifest.name,
    clock: { lead: nodeClockLead, onMoved: onNodeClockLead }
  })
  app.on('will-quit', () => { made.stop() })
  return made
}
