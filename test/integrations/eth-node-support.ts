// What the specs that need a provider of `ETH_NET_0_1_READONLY` without the build's own Ethereum node share: the address the site of the network node that is a page
// (`test/apps/integrations/node-pages/eth/`) is read from on a rig, and its install, placed first among the providers of its code as a person who added a node does.
import type { ElectronApplication } from 'playwright'
import { expect } from 'vitest'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { profileDirOf } from '../support/launch-electron.mjs'
import type { Rig } from '../web3/app-update-support.js'
import { seam } from './channel-support.js'

/** The id of the integration the node page's site offers. */
export const ETH_NODE_ID = 'node'

/**
 * The address the node's site is read from on `rig`, where it is served as the site `site`: its own address, which no name stands for. A node of Ethereum cannot be served from a `.eth`
 * name, which is read through a node, so its install would be turned away as a cycle.
 */
export const ethNodeOrigin = (rig: Rig, site: string): string => `https://${rig.gateway.roots[site] as string}.ipfs.orivon`

/** The row the node is listed under, and the principal its host runs as. */
export const ethNodeRow = (origin: string): string => `${origin}#${ETH_NODE_ID}`

/** Installs the network node a site offers as a page, from `origin`, and puts it first among the providers of its code. */
export async function installEthNode (app: ElectronApplication, origin: string): Promise<void> {
  const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, [ETH_NODE_ID])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const row = readInstalledEntries(profileDirOf(app) as string).find((entry) => entry.id === ethNodeRow(origin))
  const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', ethNodeRow(origin), row?.key ?? '', 0)
  expect(placed, JSON.stringify(placed)).toMatchObject({ ok: true })
}
