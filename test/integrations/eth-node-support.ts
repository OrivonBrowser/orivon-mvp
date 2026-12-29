// What the specs that need a provider of `ETH_NET_0_1_READONLY` without the build's own Ethereum node share: the address the site of the network node that is a page
// (`test/apps/integrations/node-pages/eth/`) is read from on a rig, or the folder it is loaded from as a developer's own, and its install, placed first among the providers of its code as a person who added a node does.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { profileDirOf } from '../support/launch-electron.mjs'
import { answerQuestion, readQuestion, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { addButton, cardOf, openQuestion, openUnpacked, turnSwitch } from '../support/unpacked-support.js'
import type { SiteFolder } from '../support/unpacked-support.js'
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

/**
 * Loads the network node a folder holds through the Unpacked view as a person does (the Developer switch, Add folder, the question answered with Add to browser), and puts it first among the providers of its code.
 * No site, name or content store serves it: the folder is read once and served at its own address under `.invalid`.
 */
export async function installEthNodeFromFolder (app: ElectronApplication, chrome: Page, folder: SiteFolder): Promise<void> {
  await turnSwitch(app, chrome, true)
  const page = await openUnpacked(app, chrome)
  await stubNativeDialogs(app, { open: [folder.path] })
  await addButton(page).click()
  await readQuestion(await openQuestion(app, page))
  await answerQuestion(app, 'Add to browser')
  const added = await waitFor(() => readInstalledEntries(profileDirOf(app) as string).some((entry) => entry.id === ethNodeRow(folder.origin)), 60_000)
  expect(added, `${folder.name} was not added: its card says ${JSON.stringify(await cardOf(page, folder.name).allTextContents())}`).toBe(true)
  const row = readInstalledEntries(profileDirOf(app) as string).find((entry) => entry.id === ethNodeRow(folder.origin))
  const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', ethNodeRow(folder.origin), row?.key ?? '', 0)
  expect(placed, JSON.stringify(placed)).toMatchObject({ ok: true })
}

/** Presses 'Allow in private windows' on the page of the node's row, as the person does in a normal window, and waits until the profile holds the answer. */
export async function allowEthNodeInPrivateWindows (app: ElectronApplication, chrome: Page, origin: string): Promise<void> {
  const page = await openIntegrations(app, chrome, `/entry/${encodeURIComponent(ethNodeRow(origin))}`)
  const box = page.locator('#section-private-windows .private-switch input')
  await box.waitFor()
  expect(await box.isChecked()).toBe(false)
  await box.click()
  expect(await waitFor(() => readInstalledEntries(profileDirOf(app) as string).some((entry) => entry.id === ethNodeRow(origin) && entry.privateWindows === true))).toBe(true)
}
