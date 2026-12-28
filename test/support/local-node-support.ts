// What the specs of the Available networks popup share for a node that runs on this computer and was installed, whoever made it: the neutral node and the reader beside it
// (`test/apps/integrations/node-pages/local-node-site.mjs`) installed through the test build's seam into a shell, the rows the reader brings, and a read of the modes the
// saved load order gives each row. The site is served from a name, not from the address of its content, so the files pinned for its origin are there for the icon its install vets.
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { LOCAL_NODE_APP_ID, LOCAL_NODE_DECLARATION, LOCAL_READER_DECLARATION, LOCAL_ROW_NETWORK, LOCAL_ROW_THROUGH, localNodeEntryId, localNodeSiteFiles, localRowEntryId } from '../apps/integrations/node-pages/local-node-site.mjs'
import { seam } from '../integrations/channel-support.js'
import { readerAdded, startHost } from '../integrations/lifetime-support.js'
import { closeElectron } from './launch-electron.mjs'
import { savedLoadOrder } from './load-order-support.js'
import { devGrant, grantRequest, manifestOf } from './web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'

/** The name the site is served from. */
export const LOCAL_NODE_SITE = 'fixlocalnode.eth'

export interface LocalNodeRun {
  readonly app: ElectronApplication
  /** The address the site is served from, the node's row (the card's id) and its principal. */
  readonly origin: string
  readonly nodeId: string
  readonly node: string
  /** The row of the reader that asks the node's code, and the row that reads the network alone. */
  readonly throughRow: string
  readonly networkRow: string
  readonly close: () => Promise<void>
}

/** What the install's outcome says when the site's integrations were added. */
const INSTALLED_OUTCOME = 'installed'

/** Launches a shell and installs the neutral local node and its reader, starting the node's host unless `start` is false (then the node sleeps, as one with no page asking does). */
export async function launchLocalNode ({ start = true }: { readonly start?: boolean } = {}): Promise<LocalNodeRun> {
  const rig: Rig = await startRig({ node: await withDeclaredTree(localNodeSiteFiles()) }, {})
  const origin = `https://${LOCAL_NODE_SITE}`
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [LOCAL_NODE_SITE]: 'node' }, owners: ownedByPublisher(LOCAL_NODE_SITE) })
    if (!await readerAdded(app)) throw new Error('the IPFS package\'s reader was not added, so no site served from the address of its content can be installed')
    await devGrant(app, grantRequest(origin, manifestOf(LOCAL_NODE_APP_ID, 'Local node site')))
    const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, [LOCAL_NODE_DECLARATION, LOCAL_READER_DECLARATION])
    if (installed.outcome !== INSTALLED_OUTCOME) throw new Error(`the local node was not installed: ${JSON.stringify(installed)}`)
    const principal = integrationPrincipal(origin, LOCAL_NODE_DECLARATION) ?? ''
    if (start) {
      const started = await startHost(app, principal)
      if (!started.ok) throw new Error(`the local node's host did not start: ${JSON.stringify(started)}`)
    }
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const running = app
  return {
    app: running,
    origin,
    nodeId: localNodeEntryId(origin),
    node: integrationPrincipal(origin, LOCAL_NODE_DECLARATION) ?? '',
    throughRow: localRowEntryId(origin, LOCAL_ROW_THROUGH),
    networkRow: localRowEntryId(origin, LOCAL_ROW_NETWORK),
    close: async () => {
      await closeElectron(running)
      await rig.close()
    }
  }
}

/** The mode each row of the saved load order has, by the row's id; empty until the registry has written it. */
export async function loadOrderModes (app: ElectronApplication): Promise<ReadonlyMap<string, string>> {
  const saved = await savedLoadOrder(app)
  const modes = new Map<string, string>()
  for (const word of saved === undefined ? [] : saved.split(' ')) {
    const at = word.lastIndexOf(':')
    if (at > 0) modes.set(word.slice(0, at), word.slice(at + 1))
  }
  return modes
}
