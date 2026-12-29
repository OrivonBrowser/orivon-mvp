// What the specs of an address under a gateway that opens as a name share: a fixture name resolver that lists a web host as serving
// its names, published on the update rig beside the pages its names open, and installed in the launched shell. A page of the rig is
// the name `<label>.fixturens`, and `<label>.<GATEWAY_HOST>` is its address under the gateway. The names are listed in the verifier's
// test fixtures as well (as `e2e-name-gateway-declared.test.ts` does), because the browser opens a gateway address as a name only for a
// name it can load now, and a hermetic run has no light client.
import type { ElectronApplication } from 'playwright'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { installResolver, SITE } from '../integrations/resolver-install-support.js'
import { launchPhase, ownedByPublisher, pageAnswer, rigRootsOf, startRig } from './app-update-support.js'
import type { PhaseOptions, Rig } from './app-update-support.js'
import { withDeclaredTree } from './first-visit-support.js'

/** The web host the resolver lists as serving its names. It does not resolve in a hermetic run, so a page that loads from it can only have come through the name. */
export const GATEWAY_HOST = 'names.gateway.test'
const NAMESPACE = '.fixturens'
/** What the resolver is called on the Name resolution page, and the heading of the group its row stands under. */
export const RESOLVER_TITLE = 'Declared gateway names'
export const NAMES_HEADING = `Names ending ${NAMESPACE}`

/** The name a page of the rig is opened as. */
export const nameOf = (label: string): string => `${label}${NAMESPACE}`

/** The address of that name under the gateway, without a scheme. */
export const gatewayAddressOf = (label: string): string => `${label}.${GATEWAY_HOST}`

export interface GatewayRig {
  readonly rig: Rig
  /** Launches the shell on the rig and adds the resolver; `installed` is how the install came out (`installed` when it went through). */
  readonly start: (options?: Pick<PhaseOptions, 'args' | 'env'>) => Promise<{ readonly app: ElectronApplication, readonly installed: string }>
}

/**
 * `pages` (label -> files) are published on a rig and opened as `nameOf(label)`. The resolver's table names each page by the content identifier the same files get on a
 * gateway of their own, since the table is written before the rig that serves them exists.
 */
export async function startGatewayRig (pages: Record<string, Record<string, string | Uint8Array>>): Promise<GatewayRig> {
  const labels = Object.keys(pages)
  const roots = await rigRootsOf(pages)
  const resolver = await withDeclaredTree(fixturensResolverFiles({
    title: RESOLVER_TITLE,
    gateways: [{ host: GATEWAY_HOST, namespace: NAMESPACE }],
    names: Object.fromEntries(labels.map((label) => [nameOf(label), pageAnswer(roots[label]!)]))
  }))
  const rig = await startRig({ resolver, ...pages }, {})
  return {
    rig,
    start: async (options = {}) => {
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver', ...Object.fromEntries(labels.map((label) => [nameOf(label), label])) }, owners: ownedByPublisher(SITE), ...options })
      return { app, installed: await installResolver(app) }
    }
  }
}
