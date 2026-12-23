// A bitcoin: link a page holds opens the payment sheet when the person has chosen the integration that reads the scheme's links as payments
// (the wallet package's links row, added from the build's packet and chosen on the Link schemes page): that integration's own page is asked what the
// link asks, and the person is asked on the tab that held the link, with the amount the link states and the words the page wrote shown apart from it,
// and the payment is sent to the person's Bitcoin node after the route is confirmed and its signature given, and not before. A link with no address on
// the chain makes the row say Orivon cannot pay it. Until the row is chosen the link asks each time, and an app the person chose for the scheme keeps the
// link, and an installed app that merely lists the scheme does not turn the link into a question. An ordinary loopback website
// holds the links and each is a real click; the Account holds the published BIP-39 test phrase and its coin is served by an
// Esplora fixture on loopback. NOTHING LAUNCHES: the OS openers are stubs on PATH that record their argument.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-link-schemes-wallet.test.ts
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transaction } from '@scure/btc-signer'
import { hex } from '@scure/base'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { appManifest, grantApp, startAppServer, type AppServer } from '../app-behaviours/app-behaviour-support.js'
import { builtPackets } from '../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { ACCOUNT_DECLARATION_ID, BTC_CRYPTO_DECLARATION_ID, LINKS_DECLARATION_ID, LINKS_NAME } from '../../src/packages/wallet/integration/declaration.js'
import { NO_ROUTE_WORDS } from '../../src/packages/wallet/links/plan.js'
import { WALLET_PACKET } from '../../src/packages/wallet/main/index.js'
import { BITCOIN_DECLARATION_ID } from '../../src/packages/nodes/integration/declaration.js'
import { TRANSFER_DECLARATION_ID } from '../../src/packages/wallet/transfer/declaration.js'
import { NODES_PACKET } from '../../src/packages/nodes/main/index.js'
import { shortAddress } from '../../src/main/wallet/wallet-popover-view.js'
import { startEsploraNames } from '../support/esplora-fixture.js'
import type { EsploraFixture, EsploraNames } from '../support/esplora-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, evaluateRetrying, findChrome, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { choiceInUse, choiceRadio, linkChoiceOf, showScheme } from './link-scheme-support.js'
import { asOwnWallet, writeListing } from './preinstalled-support.js'
import type { Listing } from './preinstalled-support.js'
import { bech32Of } from '../../src/packages/wallet/tests/links/encode.js'
import { BIP84, PHRASE, funding, ownScript } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'

const HTML = 'text/html; charset=utf-8'
const JS = 'text/javascript'
const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
/** The output script of MERCHANT: version 0, then the 20-byte witness program. */
const MERCHANT_SCRIPT = '0014751e76e8199196d454941c45d1b3a323f1433bd6'
const BTC_ADDRESS_0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const PAY = `bitcoin:${MERCHANT}?amount=0.001&label=Order&message=1042`
// Built, not copied: the link grammar checks an invoice's checksum and its length, nothing else. With no address on the chain there is nothing to pay.
const LIGHTNING = `bitcoin:?lightning=${bech32Of('lnbc2500u', Array.from({ length: 120 }, (_, i) => (i * 7) % 32))}`

const APP_SCRIPT = 'window.__links = []\norivon.app.onOpenUrl(function (url) { window.__links.push(url) })\n'
const APP_PAGE = '<!doctype html><title>wallet</title><body>wallet<script src="/app.js"></script></body>'
const SITE_PAGE = `<!doctype html><title>shop</title><body><a id="pay" href="${PAY}">pay</a><a id="lightning" href="${LIGHTNING}">pay by Lightning</a></body>`

/** The coin the Account holds: 200,000 sats at its first receive address, confirmed. */
const COIN = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 200_000n }], 1)

let wallet: AppServer
let site: AppServer
let names: EsploraNames
let esplora: EsploraFixture
let rig: Rig
let listing: Listing
const scratch: string[] = []
/**
 * The wallet packet listing what a payment from a link needs and nothing more: the Account that signs it, the Bitcoin Crypto, the Native SegWit list its address comes from, the links row and the direct transfer that offers the route. A first start
 * runs a page host for each row, and the listing keeps the start light enough for each list to describe itself in time. The links row starts as any added row does, idle until chosen: the build's own choice
 * of the row for `bitcoin:` is the ordinary listing's, which `e2e-pay-request.test.ts` runs.
 */
const LINKS_PACKET = { ...WALLET_PACKET, ids: [ACCOUNT_DECLARATION_ID, BTC_CRYPTO_DECLARATION_ID, 'btc-bip84', LINKS_DECLARATION_ID, TRANSFER_DECLARATION_ID], starts: {} }
/** The nodes packet listing the Bitcoin node alone: the payment's route reads the balance from a node and the signed transaction is sent to one, and no route reads or sends without it. */
const NODE_PACKET = { ...NODES_PACKET, ids: [BITCOIN_DECLARATION_ID] }
const OWNER = WALLET_PACKET.publisher.kind === 'owner' ? WALLET_PACKET.publisher.owner : ''
const NODES_OWNER = NODES_PACKET.publisher.kind === 'owner' ? NODES_PACKET.publisher.owner : ''

beforeAll(async () => {
  wallet = await startAppServer({ '/': { type: HTML, body: APP_PAGE }, '/app.js': { type: JS, body: APP_SCRIPT } })
  site = await startAppServer({ '/': { type: HTML, body: SITE_PAGE } })
  names = await startEsploraNames({ coins: [{ address: BTC_ADDRESS_0, txid: COIN.txid, hex: hex.encode(COIN.raw), sats: 200_000 }] })
  esplora = names.first
  const [built, node, ...rest] = await builtPackets(process.cwd(), { packets: [LINKS_PACKET, NODE_PACKET], sites: [] })
  if (built === undefined || node === undefined || rest.length > 0) throw new Error('the build did not make exactly the wallet packet and the nodes packet')
  listing = writeListing([], [asOwnWallet(built), node])
  const treeOf = async (packet: BuiltPacket): Promise<Record<string, string>> => await withDeclaredTree(Object.fromEntries([...packet.files].map(([path, bytes]) => [path.slice(1), new TextDecoder().decode(bytes)])))
  rig = await startRig({ wallet: await treeOf(built), nodes: await treeOf(node) }, {})
})
afterAll(async () => {
  for (const server of [wallet, site]) await server.close()
  await names.close()
  await rig.close()
  listing.dispose()
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** `xdg-open` and its siblings on PATH, recording what they are given and launching nothing. */
function stubOpeners (): { dir: string, launched: () => string } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-e2e-openers-'))
  scratch.push(dir)
  const log = join(dir, 'launched.log')
  for (const name of ['xdg-open', 'gio', 'gnome-open', 'kde-open', 'kde-open5', 'exo-open', 'gvfs-open']) {
    writeFileSync(join(dir, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexit 0\n`)
    chmodSync(join(dir, name), 0o755)
  }
  return { dir, launched: () => { try { return readFileSync(log, 'utf8') } catch { return '' } } }
}

async function launch (seed?: (dir: string) => void): Promise<{ app: ElectronApplication, chrome: Page, launched: () => string }> {
  const openers = stubOpeners()
  const app = await launchPhase(rig, {
    names: { [WALLET_PACKET.address]: 'wallet', [NODES_PACKET.address]: 'nodes' },
    owners: { [WALLET_PACKET.address]: OWNER, [NODES_PACKET.address]: NODES_OWNER },
    ...(seed === undefined ? {} : { seed: async (dir: string) => { seed(dir) } }),
    env: { ...listing.env, PATH: `${openers.dir}:${process.env['PATH'] ?? ''}`, ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ...names.env }
  })
  const chrome = findChrome(app)
  try {
    await stubNativeDialogs(app)
    await grantApp(app, wallet.origin, { ...appManifest('link-payer', { fs: { quotaBytes: 1024 }, protocols: ['bitcoin'] }), name: 'Payer app' }, [{ capability: 'fs', patterns: [] }])
  } catch (error) {
    await closeElectron(app)
    throw error
  }
  return { app, chrome, launched: openers.launched }
}

/** Chooses the integration that opens `bitcoin:` links on the Link schemes page, as the person does: the links row the packet added is the one named. */
async function chooseLinksRow (app: ElectronApplication, chrome: Page): Promise<string> {
  const page = await openIntegrations(app, chrome, '/type/link-scheme?scheme=bitcoin')
  await page.waitForSelector('#scheme-detail')
  const detail = await showScheme(page, 'bitcoin')
  const opener = (await detail.locator('.ls-ix-name').allTextContents()).join()
  await choiceRadio(detail, 'bitcoin', 'Open through Orivon').click()
  // The page closes only once main holds the choice: a press that has not reached main yet is lost with the page.
  expect(await waitFor(async () => (await linkChoiceOf(page, 'bitcoin'))?.current === 'orivon', 30_000), 'main holds Open through Orivon for bitcoin:').toBe(true)
  expect(await waitFor(async () => await choiceInUse(await showScheme(page, 'bitcoin')) === 'Open through Orivon', 30_000), 'the page marks it in use').toBe(true)
  await page.close()
  return opener
}

const broadcasts = (): string[] => esplora.requests.filter((request) => request.method === 'POST' && request.url === '/tx').map((request) => request.body ?? '')
const linksOf = async (view: Page): Promise<string[]> => await evaluateRetrying(view, () => (window as unknown as { __links?: string[] }).__links ?? [])

it('[app:scheme-link-bitcoin-opens-the-payment-sheet] a bitcoin: link asks to send the amount it states, with the page\'s words apart, sends nothing on Reject, and sends once on Confirm', async () => {
  const { app, chrome, launched } = await launch()
  try {
    await runPhase('a link paid from the built-in wallet', async (check) => {
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the links row of the wallet packet is the one the Link schemes page offers to open bitcoin: links', await chooseLinksRow(app, chrome) === LINKS_NAME)
      const siteView = await visit(app, chrome, `${site.origin}/`)

      await siteView.click('#pay')
      const sheet = await waitConfirm(app)
      await sheet.waitForSelector('.cs-route[data-selected]')
      const said = await readConfirm(sheet)
      const route = await sheet.evaluate(() => (document.querySelector('.cs-route[data-selected] .cs-route-line')?.textContent ?? '').replace(/\s+/g, ' ').trim())
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the sheet names the page and asks to pay the amount the link states, though an installed app lists the scheme', said.asker.includes(new URL(site.origin).host) && said.asks === 'asks you to pay 0.001 BTC' && await questionGone(app), JSON.stringify(said))
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the amount line says whose reading the amount is, in the name the integration gave itself', said.shellRows.includes(`Amount: 0.001 BTC, as ${LINKS_NAME} (as it names itself) read it`), JSON.stringify(said.shellRows))
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the route it offers ends at the address the link names, shortened', route.includes('BTC (Bitcoin)') && route.includes(shortAddress(MERCHANT)), route)
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the label and the message of the link are one row apart, as the page\'s words', said.payloadRows.includes('The page says: Order: 1042') && !said.headline.includes('Order') && !said.shellRows.join(' ').includes('Order'), JSON.stringify(said))

      await pressReject(sheet)
      await delay(ABSENCE_SETTLE_MS)
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] Cancel sends nothing and asks nothing more', await confirmGone(app) && await questionGone(app) && broadcasts().length === 0)

      await siteView.click('#pay')
      const again = await waitConfirm(app)
      await again.waitForSelector('.cs-route[data-selected]')
      await pressConfirm(again)
      // Pay signs nothing itself: the transaction has a sheet of its own, with no routes in it, and nothing is sent before it is confirmed.
      const leg = await waitConfirm(app, true, 60_000)
      await leg.waitForFunction(() => document.querySelector('.cs-route') === null && document.querySelector('.cs')?.getAttribute('data-phase') === 'ask')
      await leg.waitForSelector('.cs:not(.arming)')
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the transaction is asked in a sheet of its own for the same page, and nothing is sent before it is confirmed', (await readConfirm(leg)).asker.includes(new URL(site.origin).host) && broadcasts().length === 0)
      await pressConfirm(leg)

      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the node was sent one transaction', await waitFor(() => broadcasts().length === 1, 60_000), String(broadcasts().length))
      const sent = broadcasts()
      const tx = sent.length === 1 ? Transaction.fromRaw(hex.decode(sent[0] as string), { allowUnknownOutputs: true, allowUnknownInputs: true }) : undefined
      const outputs = tx === undefined ? [] : Array.from({ length: tx.outputsLength }, (_, at) => tx.getOutput(at))
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] it pays the link\'s amount to the link\'s address', outputs.some((output) => output.amount === 100_000n && hex.encode(output.script as Uint8Array) === MERCHANT_SCRIPT), String(sent.length))

      await siteView.click('#lightning')
      const lightning = await readQuestion(await waitQuestion(app))
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] a link with no address on the chain makes the row say Orivon cannot pay it, in its name, and opens no sheet', lightning.title === 'Payment link' && lightning.message === `${LINKS_NAME} says: ${NO_ROUTE_WORDS}` && lightning.buttons.join('|') === 'Close' && await confirmGone(app), JSON.stringify(lightning))
      await answerQuestion(app, 'Close')

      check('the link went nowhere else: the system\'s opener launched nothing and no native message box was opened', launched() === '' && (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:scheme-link-bitcoin-opens-the-payment-sheet] an app the person chose for bitcoin: keeps the link: it is sent to the app, and no sheet opens', async () => {
  const { app, chrome, launched } = await launch((dir) => {
    writeFileSync(join(dir, 'scheme-handlers.json'), JSON.stringify({ version: 1, schemes: { bitcoin: wallet.origin } }))
  })
  try {
    await runPhase('a link sent to the app the person chose', async (check) => {
      const before = broadcasts().length
      const siteView = await visit(app, chrome, `${site.origin}/`)
      await siteView.click('#pay')
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the app is opened and sent exactly the link', await waitFor(() => findViewShowing(app, chrome, `${wallet.origin}/`) !== undefined))
      const view = findViewShowing(app, chrome, `${wallet.origin}/`) as Page
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the link reached the app once, unchanged', await waitFor(async () => (await linksOf(view)).length === 1) && (await linksOf(view))[0] === PAY)
      await delay(ABSENCE_SETTLE_MS)
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] no sheet and no question opened, nothing was sent to the node, and the system launched nothing', await confirmGone(app) && await questionGone(app) && broadcasts().length === before && launched() === '')
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:link-scheme-that-opens-payments-is-asked-what-a-link-asks-and-the-sheet-opens-on-the-tab] the row asks nothing until chosen, and once chosen a link opens the sheet only after the click, for the page that held it; chosen away from, the link asks again', async () => {
  const { app, chrome, launched } = await launch()
  try {
    await runPhase('a row that reads payment links', async (check) => {
      // The node's fixture serves the whole file, so what an earlier test sent is not this one's.
      const before = broadcasts().length
      const siteView = await visit(app, chrome, `${site.origin}/`)
      check('[app:link-scheme-that-opens-payments-is-asked-what-a-link-asks-and-the-sheet-opens-on-the-tab] nothing is asked of the person while the page is open', await confirmGone(app) && await questionGone(app))

      await siteView.click('#pay')
      const asking = await waitQuestion(app)
      check('[app:link-scheme-that-opens-payments-is-asked-what-a-link-asks-and-the-sheet-opens-on-the-tab] while the row is idle the link asks where to open it, and no payment sheet opens', await confirmGone(app) && (await readQuestion(asking)).buttons.includes('Cancel'))
      await answerQuestion(app, 'Cancel')

      await chooseLinksRow(app, chrome)
      const view = await visit(app, chrome, `${site.origin}/`)
      await delay(ABSENCE_SETTLE_MS)
      check('[app:link-scheme-that-opens-payments-is-asked-what-a-link-asks-and-the-sheet-opens-on-the-tab] the row alone, with no click, opens nothing', await confirmGone(app) && await questionGone(app))
      await view.click('#pay')
      const sheet = await waitConfirm(app)
      const said = await readConfirm(sheet)
      check('[app:link-scheme-that-opens-payments-is-asked-what-a-link-asks-and-the-sheet-opens-on-the-tab] the click opens the sheet on the tab for the page that held the link, with the amount the link states', said.asker.includes(new URL(site.origin).host) && said.asks === 'asks you to pay 0.001 BTC', JSON.stringify(said))
      await pressReject(sheet)
      await delay(ABSENCE_SETTLE_MS)
      check('[app:link-scheme-that-opens-payments-is-asked-what-a-link-asks-and-the-sheet-opens-on-the-tab] Cancel sends nothing, and the system opened nothing', broadcasts().length === before && launched() === '', JSON.stringify({ sent: broadcasts().length - before, launched: launched() }))

      const page = await openIntegrations(app, chrome, '/type/link-scheme?scheme=bitcoin')
      await page.waitForSelector('#scheme-detail')
      await choiceRadio(await showScheme(page, 'bitcoin'), 'bitcoin', 'Ask each time').click()
      await page.close()
      const again = await visit(app, chrome, `${site.origin}/`)
      await again.click('#pay')
      await waitQuestion(app)
      check('[app:link-scheme-that-opens-payments-is-asked-what-a-link-asks-and-the-sheet-opens-on-the-tab] with the row no longer chosen the link asks again and no sheet opens', await confirmGone(app))
      await answerQuestion(app, 'Cancel')
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)
