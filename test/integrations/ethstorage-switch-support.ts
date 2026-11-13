// What the specs that turn EthStorage files on and off share: the page of the integration that serves web3:// with its switch in Settings, and the same
// file opened with the switch off, on and off again, whichever row serves it (the one the browser comes with, or a copy a site offers).
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { ETHSTORAGE_NAME, ETHSTORAGE_PORT, STORED_FILE } from '../support/ethstorage-server.js'
import type { EthStorageServer } from '../support/ethstorage-server.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { ETHSTORAGE_SITE } from '../support/web3-ethstorage-chain.js'
import { profileOf } from '../web3/app-update-support.js'
import { probe, readPage } from './protocol-serving-support.js'
import { originOf } from './web3-protocol-support.js'

/** What Settings says beside the switch, and what the page of an EthStorage file says while it is off. */
export const SWITCH_WORDS = `Connects to ${ETHSTORAGE_NAME}:${String(ETHSTORAGE_PORT)}`
export const OFF_WORDS = 'EthStorage files are turned off'

type Check = (name: string, pass: boolean, detail?: string) => void

const SHOTS = process.env['ORIVON_SHOTS_DIR']

/** The page in light and in dark under `ORIVON_SHOTS_DIR`, for reading what the person sees; nothing when the variable is not set. */
export async function shoot (page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await new Promise((resolve) => setTimeout(resolve, 400))
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
  }
}

/** The record the browser keeps of what the row holds, as Settings changes it. */
function heldGrants (app: ElectronApplication, principal: string): Array<{ id: string, optional: boolean, on: boolean }> {
  const file = join(profileOf(app), 'integrations', 'grants.json')
  const records = (JSON.parse(readFileSync(file, 'utf8')) as { grants: Array<{ principal: string, grants: Array<{ id: string, optional: boolean, on: boolean }> }> }).grants
  return records.find((record) => record.principal === principal)?.grants ?? []
}

/** The switch of the EthStorage need on the page of row `rowId`, and the words beside it. */
export async function switchOf (running: ElectronApplication, chrome: Page, rowId: string): Promise<{ page: Page, words: string, typeWords: string, isOn: boolean }> {
  const page = await openIntegrations(running, chrome, entryPath(rowId))
  const line = page.locator('#section-grants .entry-grant', { hasText: SWITCH_WORDS })
  await line.waitFor({ timeout: 20_000 })
  const type = page.locator('#section-grants .entry-grant', { hasText: 'Serves the pages of' }).first()
  return { page, words: ((await line.textContent()) ?? '').trim(), typeWords: ((await type.textContent()) ?? '').trim(), isOn: await line.locator('input[type=checkbox]').isChecked() }
}

async function flip (running: ElectronApplication, chrome: Page, rowId: string, on: boolean): Promise<void> {
  const page = await openIntegrations(running, chrome, entryPath(rowId))
  const line = page.locator('#section-grants .entry-grant', { hasText: SWITCH_WORDS })
  await line.waitFor({ timeout: 20_000 })
  const box = line.locator('input[type=checkbox]')
  if (await box.isChecked() !== on) await line.locator('.switch').click()
  expect(await waitFor(async () => await box.isChecked() === on, 20_000)).toBe(true)
}

/** The view of the tab at `prefix`. */
async function shownView (running: ElectronApplication, chrome: Page, prefix: string): Promise<Page> {
  await waitFor(() => findViewShowing(running, chrome, prefix) !== undefined, 20_000)
  return findViewShowing(running, chrome, prefix) as Page
}

/** What the page the tab shows at `prefix` says, once it says `words`; whatever it said last when it never does. */
async function saysWhen (running: ElectronApplication, chrome: Page, prefix: string, words: string): Promise<string> {
  let said = ''
  await waitFor(async () => {
    const view = findViewShowing(running, chrome, prefix) as Page | undefined
    if (view === undefined) return false
    said = (await readPage(view)).text
    return said.includes(words)
  }, 60_000)
  return said
}

/**
 * The file of the EthStorage directory opened with the switch of the row `rowId` as it is, then turned on and then off again. `principal` names the record it keeps.
 * Every piece that was served was asked of the stand-in server by its real name, and what the page shows came out of the hash Ethereum holds for it.
 */
export async function ethstorageSwitchRun (running: ElectronApplication, chrome: Page, rowId: string, principal: string, server: EthStorageServer, check: Check): Promise<void> {
  const address = `web3://${ETHSTORAGE_SITE}/`
  const prefix = `${originOf(ETHSTORAGE_SITE)}/`

  const before = await switchOf(running, chrome, rowId)
  await shoot(before.page, `${rowId.replace(/[^a-z0-9]+/gi, '-')}-ethstorage-switch-off`)
  check(`Settings lists the server beside a switch that is off, with the reason it is wanted (${JSON.stringify(before.words)})`, !before.isOn && before.words.includes('Reads the files a web3:// address keeps in EthStorage'))
  check(`the line of the protocol says it connects only to the servers named below (${JSON.stringify(before.typeWords)})`, before.typeWords.includes('and connects only to the servers named below'))
  check(`the record holds the need off (${JSON.stringify(heldGrants(running, principal))})`, heldGrants(running, principal).some((grant) => grant.id === `net:${ETHSTORAGE_NAME}:${String(ETHSTORAGE_PORT)}` && grant.optional && !grant.on))

  await clickAddressBarRetrying(chrome, address)
  const off = await saysWhen(running, chrome, prefix, OFF_WORDS)
  check(`with it off, the file's page says EthStorage files are off and where to turn them on (${JSON.stringify(off)})`, off.includes(OFF_WORDS) && off.includes(SWITCH_WORDS) && off.includes('Settings'))
  check(`and no piece was asked of the server (${JSON.stringify(server.asked)})`, server.asked.length === 0)

  await flip(running, chrome, rowId, true)
  await shoot((await switchOf(running, chrome, rowId)).page, `${rowId.replace(/[^a-z0-9]+/gi, '-')}-ethstorage-switch-on`)
  check(`turned on in Settings, the record holds the need on (${JSON.stringify(heldGrants(running, principal))})`, heldGrants(running, principal).some((grant) => grant.id === `net:${ETHSTORAGE_NAME}:${String(ETHSTORAGE_PORT)}` && grant.on))
  await clickAddressBarRetrying(chrome, address)
  const reached = await waitFor(() => server.asked.length > 0, 60_000)
  const view = findViewShowing(running, chrome, prefix) as Page
  const file = await probe(view, '/index.html')
  const shown = await readPage(await shownView(running, chrome, prefix))
  check(`the server was asked once the switch was on (${JSON.stringify([server.asked, server.seen, file.status, shown.says, shown.text.slice(0, 300)])})`, reached)
  check(`the file opens: its status and size are the piece's (${JSON.stringify([file.status, file.bytes, file.headers['content-type']])})`, file.status === 200 && file.bytes === STORED_FILE.length)
  check(`the piece was asked of the server by its name, once for the file, and no other (${JSON.stringify(server.asked)})`, server.asked.length > 0 && server.asked.every((asked) => asked === `${STORED_FILE.name}#${String(STORED_FILE.chunk)}`))

  const askedOn = server.asked.length
  await flip(running, chrome, rowId, false)
  check(`turned off again, the record holds the need off (${JSON.stringify(heldGrants(running, principal))})`, heldGrants(running, principal).some((grant) => grant.id === `net:${ETHSTORAGE_NAME}:${String(ETHSTORAGE_PORT)}` && !grant.on))
  await clickAddressBarRetrying(chrome, address)
  const again = await saysWhen(running, chrome, prefix, OFF_WORDS)
  const filed = await probe(findViewShowing(running, chrome, prefix) as Page, '/index.html')
  check(`the file's page says EthStorage files are off again, and asks no server (${JSON.stringify([filed.status, again])})`, filed.status === 501 && filed.text.includes(OFF_WORDS) && again.includes(OFF_WORDS) && server.asked.length === askedOn)
}
