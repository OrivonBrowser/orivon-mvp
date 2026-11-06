// What a local node needs from Electron, in one place: the utility process it
// is forked as, where its files are, the proxy check, and its data directory.
// A node's own subsystem (local-node-subsystem.ts) says only which kind it is,
// which port it listens on and when a test build serves it otherwise.

import { join } from 'node:path'
import { app } from 'electron'
import type { NodeIdentity } from '../../protocols/local-node/kind.js'
import { envName } from '../../protocols/local-node/protocol.js'
import { hostForker } from '../diagnostics/host-fork.js'
import { LocalNodeController } from './local-node-controller.js'
import { locateArtifact } from './local-node-artifact.js'
import type { LocalNodeManifest } from './local-node-artifact.js'
import { unproxiedGateways } from './proxy-check.js'
import { DEFAULT_ENDPOINTS } from './endpoints.js'
import { onOwnNodeRouteMoved, ownNodeEndpoint, ownRequestsTunnelled } from '../route/own-requests.js'
import { systemProxyFor } from '../route/system-proxy.js'
import { nodesRunThroughTunnel } from './node-route.js'
import type { NodeChainAnswerer } from './node-chain-answerer.js'
import type { NodeSecret } from '../../protocols/local-node/protocol.js'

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
  /** The secret a kind needs for each start. */
  readonly secret?: () => Promise<NodeSecret | undefined>
  /** The chain the node's component imports, when it does: absent for a node that does not. */
  readonly chain?: NodeChainAnswerer
}

/** The controller of a node, stopped when the app quits. The process is forked the first time something asks for the node. */
export function createLocalNodeController (spec: LocalNodeSpec): LocalNodeController {
  const made = new LocalNodeController({
    kind: spec.kind,
    fork: hostForker({ module: join(__dirname, 'local-node-host.js'), serviceName: `Orivon ${spec.kind.noun}`, prefix: `[${spec.kind.name}]`, unlimited: process.env[envName(spec.kind.name, 'LOG')] === '1' }),
    artifact: async () => await locateArtifact({ env: process.env, packaged: app.isPackaged, resourcesPath: process.resourcesPath, sourceRoot: app.getAppPath() }, spec.manifest, spec.kind),
    // A node that dials around a proxy would show a person's address to its peers that the proxy was set to hide (T20).
    // While the whole browser is on the tunnel the default session answers with the tunnel's own front, so the question goes to the
    // session that follows the system alone: a node that runs through the tunnel is not asked (`route`), and one that runs direct
    // beside the tunnel ("Use tunnel to run network nodes" off) is refused only by a proxy the system itself sets.
    // The setting counts before the proxy it sets is seen: a node asked for in the moment between the two must not start around the tunnel.
    proxyConfigured: async () => (await unproxiedGateways(['https://example.com/'], async (url) => ownRequestsTunnelled() ? await systemProxyFor(url) : await app.resolveProxy(url))).length === 0,
    route: { required: nodesRunThroughTunnel, endpoint: async () => await ownNodeEndpoint(spec.kind.name), onMoved: onOwnNodeRouteMoved },
    ...(spec.disabled === undefined ? {} : { disabled: spec.disabled }),
    ...(spec.options === undefined ? {} : { options: spec.options }),
    ...(spec.secret === undefined ? {} : { secret: spec.secret }),
    ...(spec.chain === undefined ? {} : { chain: spec.chain }),
    apiPort: spec.apiPort,
    dataDir: () => join(app.getPath('userData'), spec.kind.name),
    // Test builds never run a node (their `disabled` says so), so the verifier's test seam has nothing to override here.
    dohEndpoints: DEFAULT_ENDPOINTS.dnsOverHttps,
    files: spec.manifest.files,
    apiPortTaken: spec.apiPortTaken,
    componentName: spec.manifest.name
  })
  app.on('will-quit', () => { made.stop() })
  return made
}
