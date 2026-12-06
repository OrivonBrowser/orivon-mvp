// One walk through the web3:// protocol the browser comes with, on a node that holds the two sites of `web3-sites.ts`: an address typed in
// the bar or followed from a link opens as the page its contract answers, both resolve modes and a body in chunks, a loading screen says what
// is read, an address with no contract and one on another chain are pages that say so, and the row is listed under Protocols, says when no
// node answers, and goes off and on. The two specs that run it differ in the node: a small one in this process, or a real one in Docker. Either is reached through
// a node the browser is given as a page a site offers, which relays the node's answers and which the person can switch off, as any added node; the launch has no
// stand-in node of the suite's, which no switch ends.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { EMPTY_ADDRESS, MANUAL_SITE, RESOURCE_SITE } from '../support/devnets/web3-sites.js'
import { overlayShown, waitOverlay } from '../support/auth-support.js'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { indexRow, openFromIndex, openIntegrations } from '../support/integrations-page-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { findChrome, findViewShowing, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { connectCapabilities } from '../apps/integrations/site-files.mjs'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { verifierListening } from './code-support.js'
import { seam as hosting } from './install-seam-support.js'
import { probe, readPage, readScreen, shownPage } from './protocol-serving-support.js'
import { controlsOf, delayedNode, ETHEREUM_CODE, healthOfRow, originOf, request, WEB3_HEADING, WEB3_ROW_ID, WEB3_ROW_NAME, WEB3_SCHEME } from './web3-protocol-support.js'

export const SLOW_NODE_MS = 1_500
const MANUAL = `web3://${MANUAL_SITE}/`
const RESOURCE = `web3://${RESOURCE_SITE}/`
const NO_SERVICE = 'No integration serves web3:// addresses.'
const HTML = 'text/html; charset=utf-8'
const SITE_PAGE = `<!doctype html><title>links</title><body>
<a id="manual" href="${MANUAL}note.txt">manual</a>
<a id="resource" href="${RESOURCE}chunked/0">resource</a>
</body>`

/** Runs the walk against the Ethereum node at `nodeUrl` (chain id 1, holding the two sites), launching its own shell. */
export async function runWeb3Journey (nodeUrl: string): Promise<void> {
  const chain = await delayedNode(nodeUrl)
  const site: AppServer = await startAppServer({ '/': { type: HTML, body: SITE_PAGE } })
  // The node the walk reads through is a page a site offers, whose host asks `chain` for what it is asked: a person adds a node so, and switches it off so.
  const node = await withDeclaredTree(ethNodePageSiteFiles({ appId: 'web3.journey.node', uses: [], capabilities: connectCapabilities(chain.url), forward: chain.url }))
  const rig = await startRig({ node }, {})
  // Served from the address of its files, not from a name: a node that answers the code a name resolver reads through cannot be loaded from a name that resolver must read first.
  const nodeOrigin = `https://${rig.gateway.roots['node']!}.ipfs.orivon`
  const nodeRowId = `${nodeOrigin}#node`
  let app: ElectronApplication | undefined
  try {
    await runPhase('web3-protocol', async (check) => {
      const launched = await launchPhase(rig, { names: {} })
      app = launched
      const chrome = findChrome(launched) as Page
      const running = launched
      await stubNativeDialogs(running)
      expect(await verifierListening(running)).toBe(true)
      const go = async (address: string): Promise<void> => { await clickAddressBarRetrying(chrome, address) }
      const viewAt = (address: string): Page => findViewShowing(running, chrome, `${originOf(address)}/`) as Page

      // ---- 0. the row: listed under Protocols as the one in use, and its health follows the Ethereum node the person has ----
      const page = await openIntegrations(running, chrome)
      check('the index has a row for Protocols', await indexRow(page, 'Protocols').count() === 1)
      await openFromIndex(page, 'Protocols')
      check('the list names the scheme the row opens', await waitFor(async () => await page.locator('h3.group-head', { hasText: WEB3_HEADING }).isVisible().catch(() => false), 20_000))
      const row = page.locator('.irow', { hasText: WEB3_ROW_NAME }).first()
      check('and shows the row as the one in use', await waitFor(async () => await row.locator('.default-badge').isVisible().catch(() => false), 20_000))
      console.log(`[web3-protocol] the row offers: ${JSON.stringify(await controlsOf(row))}`)
      // The e2e build keeps the light client off and the launch gives no stand-in node, so no Ethereum node is working in the list until a page is added as one.
      check(`with no Ethereum node working, the row says so (${await healthOfRow(page, WEB3_ROW_NAME)})`, await waitFor(async () => (await healthOfRow(page, WEB3_ROW_NAME)).includes('no Ethereum node'), 20_000))
      const added = await hosting<{ outcome: string }>(running, 'install', `${nodeOrigin}/`, ['node'])
      expect(added.outcome, JSON.stringify(added)).toBe('installed')
      check(`it works once a node of the list answers (${await healthOfRow(page, WEB3_ROW_NAME)})`, await waitFor(async () => (await healthOfRow(page, WEB3_ROW_NAME)).startsWith('Working'), 20_000))
      const off = await request(page, { type: 'setState', id: nodeRowId, key: ETHEREUM_CODE, state: 'off' })
      check(`with that node off, it says there is none (${JSON.stringify(off)} ${await healthOfRow(page, WEB3_ROW_NAME)})`, await waitFor(async () => (await healthOfRow(page, WEB3_ROW_NAME)).includes('no Ethereum node'), 20_000))
      await request(page, { type: 'setState', id: nodeRowId, key: ETHEREUM_CODE, state: 'on' })
      check('and works again once it is on', await waitFor(async () => (await healthOfRow(page, WEB3_ROW_NAME)).startsWith('Working'), 20_000))

      // ---- 1. a contract not read yet, with a slow node: the loading screen says who is working and what it is asking ----
      chain.setDelay(SLOW_NODE_MS)
      await go(RESOURCE)
      const screen = await waitOverlay(running, 'loading-screen')
      const seen: string[] = []
      let by = ''
      const reported = await waitFor(async () => {
        const reading = await readScreen(screen)
        seen.push(reading.detail)
        by = reading.by
        return reading.detail === 'Asking your Ethereum nodes for the newest block'
      }, SLOW_NODE_MS * 12)
      check(`the loading screen names the integration and what it asks (${JSON.stringify({ by, seen: [...new Set(seen)] })})`, reported && by.includes(WEB3_ROW_NAME))
      const resource = await shownPage(running, chrome, `${originOf(RESOURCE_SITE)}/`, SLOW_NODE_MS * 20)
      chain.setDelay(0)
      check(`the page loads once the node has answered (${JSON.stringify(resource)})`, resource?.title === 'resource' && resource.text.includes('resource requests'))
      check('and the loading screen goes', await waitFor(async () => !await overlayShown(running, 'loading-screen'), 20_000))
      check('the bar shows the address as written', (await waitForTab(chrome, { address: RESOURCE }, 30_000)).ok)

      // ---- 2. resource requests (ERC-5219): the query, a status of the contract's own, a path it has not, a body in three chunks ----
      let view = viewAt(RESOURCE_SITE)
      const echo = await probe(view, '/echo?a=1&b=two%20words')
      check(`the query reaches the contract as parameters (${echo.text})`, echo.status === 200 && echo.text === 'params: a=1 b=two words' && (echo.headers['content-type'] ?? '').startsWith('text/plain'))
      await go(`${RESOURCE}teapot`)
      const teapot = await shownPage(running, chrome, `${originOf(RESOURCE_SITE)}/teapot`)
      check(`a status the browser lets no protocol give is a page that says the source could not be verified, not the contract's (${JSON.stringify(teapot)})`, teapot?.title === 'Cannot verify this site' && teapot.text.includes('418'))
      await go(RESOURCE)
      await waitForTab(chrome, { address: RESOURCE }, 30_000)
      view = viewAt(RESOURCE_SITE)
      const nothing = await probe(view, '/nope')
      check(`a path it has not is its own 404 (${JSON.stringify([nothing.status, nothing.text])})`, nothing.status === 404 && nothing.text === 'There is nothing at this path.')
      const chunked = await probe(view, '/chunked/0')
      check(`a body in three chunks is served whole, with its length (${JSON.stringify([chunked.status, chunked.bytes, chunked.headers['content-length']])})`, chunked.status === 200 && chunked.bytes === 300 && chunked.headers['content-length'] === '300' && chunked.text === `${'a'.repeat(100)}${'b'.repeat(100)}${'c'.repeat(100)}`)
      check(`and the page carries what the core sets (${JSON.stringify(chunked.headers)})`, chunked.headers['x-content-type-options'] === 'nosniff' && (chunked.headers['x-orivon-loaded-under'] ?? '') !== '')

      // ---- 3. manual mode (ERC-6860): the path as written, a file by its extension, a revert is the contract refusing the path ----
      await go(`web3://${MANUAL_SITE}:1/`)
      const typed = await waitForTab(chrome, { address: MANUAL }, 30_000)
      const manual = await shownPage(running, chrome, `${originOf(MANUAL_SITE)}/`)
      check(`typed with :1, the bar shows the address without it and the page is the contract's (${JSON.stringify([typed.info, manual])})`, typed.ok && manual?.title === 'manual' && manual.text.includes('manual mode'))
      const manualView = viewAt(MANUAL_SITE)
      const note = await probe(manualView, '/note.txt')
      check(`a file is typed by its extension (${JSON.stringify([note.status, note.text, note.headers['content-type']])})`, note.status === 200 && note.text === 'a note from the contract' && (note.headers['content-type'] ?? '').startsWith('text/plain'))
      const manualEcho = await probe(manualView, '/echo?a=1&b=two')
      check(`the path and query arrive as written (${manualEcho.text})`, manualEcho.status === 200 && manualEcho.text === 'you asked for /echo?a=1&b=two')
      const refused = await probe(manualView, '/nope')
      check(`a path the contract reverts on is a page that says it refused, in the integration's words (${JSON.stringify([refused.status, refused.text])})`, refused.status === 502 && refused.text === 'The contract refused this request.')

      // ---- 4. an address followed from a link opens the same way ----
      const links = `${site.origin}/`
      await (await visit(running, chrome, links)).click('#manual')
      const linkedManual = await waitForTab(chrome, { address: `${MANUAL}note.txt` }, 30_000)
      const linkedPage = await shownPage(running, chrome, `${originOf(MANUAL_SITE)}/note.txt`)
      check(`the click opens the address in the tab (${JSON.stringify([linkedManual.info, linkedPage])})`, linkedManual.ok && linkedPage?.text === 'a note from the contract')
      await (await visit(running, chrome, links)).click('#resource')
      const linkedChunks = await waitForTab(chrome, { address: `${RESOURCE}chunked/0` }, 30_000)
      const chunkPage = await shownPage(running, chrome, `${originOf(RESOURCE_SITE)}/chunked/0`)
      check(`and a link to the chunked path reads all of it (${JSON.stringify([linkedChunks.info, chunkPage?.text.length])})`, linkedChunks.ok && chunkPage?.text.replace(/\s/g, '').length === 300)

      // ---- 5. what is not a page of a contract: no code at the address, another chain ----
      await go(`web3://${EMPTY_ADDRESS}/`)
      const empty = await shownPage(running, chrome, `${originOf(EMPTY_ADDRESS)}/`)
      check(`an address with no contract is a page that says so, under the integration's name (${JSON.stringify(empty)})`, empty !== undefined && empty.text.includes('No contract lives at this address on Ethereum.') && (empty.says ?? '').includes(WEB3_ROW_NAME))
      await go(`web3://${MANUAL_SITE}:5/`)
      const other = await shownPage(running, chrome, 'https://web3.orivon/')
      check(`an address on another chain is refused in words (${JSON.stringify(other)})`, other !== undefined && other.text.includes('Only Ethereum mainnet is read.'))

      // ---- 6. the row off: a page it served says that no integration serves web3:// addresses, and loads again once the row is on ----
      // The list of a scheme with one row in use has no switch (it offers Default and Make default), so off and on are the commands a switch would send.
      await go(MANUAL)
      expect((await shownPage(running, chrome, `${originOf(MANUAL_SITE)}/`))?.title).toBe('manual')
      const settings = await openIntegrations(running, chrome)
      const rowOff = await request(settings, { type: 'setState', id: WEB3_ROW_ID, key: WEB3_SCHEME, state: 'off' })
      check(`the row is switched off (${JSON.stringify(rowOff)})`, JSON.stringify(rowOff) === '{"ok":true}')
      const reloadHeld = async (words: string): Promise<boolean> => await waitFor(async () => {
        const held = (tabViews(running, chrome) as Page[]).find((candidate) => candidate.url().startsWith(`${originOf(MANUAL_SITE)}/`))
        if (held === undefined) return false
        await held.reload({ waitUntil: 'load' })
        return (await readPage(held)).text.includes(words)
      }, 60_000)
      check('a reload of the page it served says that no integration serves web3:// addresses', await reloadHeld(NO_SERVICE))
      const rowOn = await request(settings, { type: 'setState', id: WEB3_ROW_ID, key: WEB3_SCHEME, state: 'on' })
      check(`the row is switched on (${JSON.stringify(rowOn)})`, JSON.stringify(rowOn) === '{"ok":true}')
      check('and the page loads as the contract\'s again', await reloadHeld('manual mode'))

      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    })
  } finally {
    if (app !== undefined) await closeElectron(app).catch(() => {})
    await rig.close()
    await site.close()
    await chain.close()
  }
}
