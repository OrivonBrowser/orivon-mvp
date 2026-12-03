// A bitcoin: link a page holds opens the built-in payment sheet: the person is asked on the tab that held the link, with the amount
// the link states and the words the page wrote shown apart from it, and the payment is sent to the person's Bitcoin node after
// the route is confirmed and its signature given, and not before. A link with no address on the chain says Orivon cannot pay it. An app the person chose for the scheme keeps the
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
import { runPhase } from '../support/e2e-helpers.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { NO_ROUTE_WORDS } from '../../src/main/wallet/bitcoin-link-plan.js'
import { shortAddress } from '../../src/main/wallet/wallet-popover-view.js'
import { startEsploraFixture } from '../support/esplora-fixture.js'
import type { EsploraFixture } from '../support/esplora-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, evaluateRetrying, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { bech32Of } from '../../src/protocols/links/tests/encode.js'
import { BIP84, PHRASE, funding, ownScript } from '../../src/wallet/btc/tests/psbt-fixtures.js'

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
let esplora: EsploraFixture
const scratch: string[] = []

beforeAll(async () => {
  wallet = await startAppServer({ '/': { type: HTML, body: APP_PAGE }, '/app.js': { type: JS, body: APP_SCRIPT } })
  site = await startAppServer({ '/': { type: HTML, body: SITE_PAGE } })
  esplora = await startEsploraFixture({ coins: [{ address: BTC_ADDRESS_0, txid: COIN.txid, hex: hex.encode(COIN.raw), sats: 200_000 }] })
})
afterAll(async () => {
  for (const server of [wallet, site]) await server.close()
  await esplora.close()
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
  const { app, chrome } = await launchShell({
    env: { PATH: `${openers.dir}:${process.env['PATH'] ?? ''}`, ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ESPLORA_URL: `http://127.0.0.1:${String(esplora.port)}` },
    ...(seed === undefined ? {} : { seedProfile: seed })
  })
  try {
    await stubNativeDialogs(app)
    await grantApp(app, wallet.origin, { ...appManifest('link-payer', { fs: { quotaBytes: 1024 }, protocols: ['bitcoin'] }), name: 'Payer app' }, [{ capability: 'fs', patterns: [] }])
  } catch (error) {
    await closeElectron(app)
    throw error
  }
  return { app, chrome, launched: openers.launched }
}

const broadcasts = (): string[] => esplora.requests.filter((request) => request.method === 'POST' && request.url === '/tx').map((request) => request.body ?? '')
const linksOf = async (view: Page): Promise<string[]> => await evaluateRetrying(view, () => (window as unknown as { __links?: string[] }).__links ?? [])

it('[app:scheme-link-bitcoin-opens-the-payment-sheet] a bitcoin: link asks to send the amount it states, with the page\'s words apart, sends nothing on Reject, and sends once on Confirm', async () => {
  const { app, chrome, launched } = await launch()
  try {
    await runPhase('a link paid from the built-in wallet', async (check) => {
      const siteView = await visit(app, chrome, `${site.origin}/`)

      await siteView.click('#pay')
      const sheet = await waitConfirm(app)
      await sheet.waitForSelector('.cs-route[data-selected]')
      const said = await readConfirm(sheet)
      const route = await sheet.evaluate(() => (document.querySelector('.cs-route[data-selected] .cs-route-line')?.textContent ?? '').replace(/\s+/g, ' ').trim())
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] the sheet names the page and asks to pay the amount the link states, though an installed app lists the scheme', said.asker.includes(new URL(site.origin).host) && said.asks === 'asks you to pay 0.001 BTC' && await questionGone(app), JSON.stringify(said))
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
      check('[app:scheme-link-bitcoin-opens-the-payment-sheet] a link with no address on the chain says Orivon cannot pay it, and opens no sheet', lightning.title === 'Bitcoin payment link' && lightning.message === NO_ROUTE_WORDS && lightning.buttons.join('|') === 'Close' && await confirmGone(app), JSON.stringify(lightning))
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
