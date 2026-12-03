// What the specs that turn EthStorage files on and off share: the page of the integration that serves web3:// with its switch in Settings, and the same
// file opened with the switch off, on and off again, whichever row serves it (the one the browser comes with, or a copy a site offers).
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { pieceBytes } from '../../src/packages/web3/client/ethstorage/tests/recorded-pieces.js'
import { ETHSTORAGE_NAME, ETHSTORAGE_PORT, STORED_FILE } from '../support/ethstorage-server.js'
import type { EthStorageServer } from '../support/ethstorage-server.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { findViewShowing, tabViews, waitFor } from '../support/smoke-helpers.mjs'
import { ETHSTORAGE_SITE } from '../support/web3-ethstorage-chain.js'
import { profileOf } from '../web3/app-update-support.js'
import { probe, readPage } from './protocol-serving-support.js'
import type { ShownPage } from './protocol-serving-support.js'
import { originOf } from './web3-protocol-support.js'

/** What Settings says beside the switch, and what the page of an EthStorage file says while it is off. */
export const SWITCH_WORDS = `Connects to ${ETHSTORAGE_NAME}:${String(ETHSTORAGE_PORT)}`
export const OFF_WORDS = 'EthStorage files are turned off'
/** The title of the stored page, which a tab shows once it has loaded the file and the page that says EthStorage files are off never does. */
const STORED_TITLE = /<title>([^<]*)<\/title>/.exec(new TextDecoder().decode(pieceBytes(STORED_FILE)))?.[1] ?? ''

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
  const line = page.locator('#section-grants .row', { hasText: SWITCH_WORDS })
  await line.waitFor({ timeout: 20_000 })
  const type = page.locator('#section-grants .row', { hasText: 'Serves the pages of' }).first()
  return { page, words: ((await line.textContent()) ?? '').trim(), typeWords: ((await type.textContent()) ?? '').trim(), isOn: await line.locator('.switch').getAttribute('aria-checked') === 'true' }
}

async function flip (running: ElectronApplication, chrome: Page, rowId: string, on: boolean): Promise<void> {
  const page = await openIntegrations(running, chrome, entryPath(rowId))
  const line = page.locator('#section-grants .row', { hasText: SWITCH_WORDS })
  await line.waitFor({ timeout: 20_000 })
  const toggle = line.locator('.switch')
  const isOn = async (): Promise<boolean> => await toggle.getAttribute('aria-checked') === 'true'
  if (await isOn() !== on) await toggle.click()
  expect(await waitFor(async () => await isOn() === on, 20_000)).toBe(true)
}

/** The views of the tabs at an address under `prefix`: a tab opened before the switch moved keeps the page it had until it is loaded again, so more than one may show it. */
const viewsAt = (running: ElectronApplication, chrome: Page, prefix: string): Page[] => (tabViews(running, chrome) as Page[]).filter((view) => view.url().startsWith(prefix))

/** Whether a loaded page is the stored file, not the page that says EthStorage files are off. */
const showsFile = (page: ShownPage): boolean => page.title === STORED_TITLE && !page.text.includes(OFF_WORDS)

/** The page of the first tab at `prefix` that `accepts`, within a minute; whatever a tab showed last when none does. */
async function shownWhen (running: ElectronApplication, chrome: Page, prefix: string, accepts: (page: ShownPage) => boolean): Promise<{ readonly accepted: boolean, readonly page: ShownPage | undefined }> {
  let last: ShownPage | undefined
  let found: ShownPage | undefined
  await waitFor(async () => {
    for (const view of viewsAt(running, chrome, prefix)) {
      const page = await readPage(view).catch(() => undefined)
      if (page === undefined) continue
      last = page
      if (accepts(page)) { found = page; return true }
    }
    return false
  }, 60_000)
  return { accepted: found !== undefined, page: found ?? last }
}

/** What a tab shows once it is loaded again, when it shows the file; whatever it showed last when it never does. */
async function reloadedShows (view: Page): Promise<ShownPage | undefined> {
  await view.reload().catch(() => undefined)
  let last: ShownPage | undefined
  await waitFor(async () => {
    last = await readPage(view).catch(() => undefined)
    return last !== undefined && showsFile(last)
  }, 60_000)
  return last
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
  const off = (await shownWhen(running, chrome, prefix, (page) => page.text.includes(OFF_WORDS))).page?.text ?? ''
  check(`with it off, the file's page says EthStorage files are off and where to turn them on (${JSON.stringify(off)})`, off.includes(OFF_WORDS) && off.includes(SWITCH_WORDS) && off.includes('Settings'))
  check(`and no piece was asked of the server (${JSON.stringify(server.asked)})`, server.asked.length === 0)

  await flip(running, chrome, rowId, true)
  await shoot((await switchOf(running, chrome, rowId)).page, `${rowId.replace(/[^a-z0-9]+/gi, '-')}-ethstorage-switch-on`)
  check(`turned on in Settings, the record holds the need on (${JSON.stringify(heldGrants(running, principal))})`, heldGrants(running, principal).some((grant) => grant.id === `net:${ETHSTORAGE_NAME}:${String(ETHSTORAGE_PORT)}` && grant.on))
  await clickAddressBarRetrying(chrome, address)
  const reached = await waitFor(() => server.asked.length > 0, 60_000)
  const view = findViewShowing(running, chrome, prefix) as Page
  const file = await probe(view, '/index.html')
  check(`the server was asked once the switch was on (${JSON.stringify([server.asked, server.seen, file.status])})`, reached)
  const entered = await shownWhen(running, chrome, prefix, showsFile)
  check(`the tab the address was entered in shows the stored page once the switch is on, and no longer the page that says it is off (${JSON.stringify([entered.page?.title, entered.page?.text.slice(0, 120), entered.page?.says])})`, entered.accepted)
  const reloaded = await Promise.all(viewsAt(running, chrome, prefix).map(reloadedShows))
  check(`a tab opened before the switch was turned on shows the stored page too once it is loaded again (${JSON.stringify(reloaded.map((page) => [page?.title, page?.text.slice(0, 120)]))})`, reloaded.length > 0 && reloaded.every((page) => page !== undefined && showsFile(page)))
  check(`the file opens: its status and size are the piece's (${JSON.stringify([file.status, file.bytes, file.headers['content-type']])})`, file.status === 200 && file.bytes === STORED_FILE.length)
  check(`the piece was asked of the server by its name, once for the file, and no other (${JSON.stringify(server.asked)})`, server.asked.length > 0 && server.asked.every((asked) => asked === `${STORED_FILE.name}#${String(STORED_FILE.chunk)}`))

  const askedOn = server.asked.length
  await flip(running, chrome, rowId, false)
  check(`turned off again, the record holds the need off (${JSON.stringify(heldGrants(running, principal))})`, heldGrants(running, principal).some((grant) => grant.id === `net:${ETHSTORAGE_NAME}:${String(ETHSTORAGE_PORT)}` && !grant.on))
  await clickAddressBarRetrying(chrome, address)
  const again = (await shownWhen(running, chrome, prefix, (page) => page.text.includes(OFF_WORDS))).page?.text ?? ''
  const filed = await probe(findViewShowing(running, chrome, prefix) as Page, '/index.html')
  check(`the file's page says EthStorage files are off again, and asks no server (${JSON.stringify([filed.status, again])})`, filed.status === 501 && filed.text.includes(OFF_WORDS) && again.includes(OFF_WORDS) && server.asked.length === askedOn)
}
