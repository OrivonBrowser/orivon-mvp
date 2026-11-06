// What the nodes of this folder take from the running browser: Electron's ordinary session, the tunnel's route for a node and the
// setting that sends the nodes through it. The one place here that touches Electron.

import { net } from 'electron'
import { BOLTZ_ENDPOINT } from '../../payments/clients/boltz.js'
import { thornodeOperators } from '../../payments/clients/thornode-operators.js'
import { esploraEndpoints } from '../../protocols/esplora/endpoints.js'
import { onOwnNodeRouteMoved, ownDirectFetch, ownNodeEndpoint, ownRequestsSettled, ownRequestsTunnelled } from '../route/own-requests.js'
import { nodesMayServeTunnelSites, nodesRunThroughTunnel } from '../verifier/node-route.js'
import { boltzTestUrl, esploraTestUrls, thornodeTestUrls } from '../verifier/test-seam.js'
import type { NodeSources } from './builtins.js'
import { createNodeFetch } from './node-fetch.js'

export function mainNodeSources (): NodeSources {
  return {
    fetchFor: (name) => createNodeFetch(name, {
      settled: ownRequestsSettled,
      throughTunnel: nodesRunThroughTunnel,
      browserTunnelled: ownRequestsTunnelled,
      endpoint: ownNodeEndpoint,
      onMoved: onOwnNodeRouteMoved,
      direct: ownDirectFetch,
      ordinary: async (url, init) => await net.fetch(url, init)
    }),
    mayServeTunnelSite: nodesMayServeTunnelSites,
    esplora: esploraEndpoints(esploraTestUrls()),
    thornode: thornodeOperators(thornodeTestUrls()),
    boltz: boltzTestUrl() ?? BOLTZ_ENDPOINT
  }
}
