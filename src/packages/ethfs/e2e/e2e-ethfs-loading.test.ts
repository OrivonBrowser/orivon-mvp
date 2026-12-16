// A file stored on Ethereum in EthFS loads as a page, served by the pre-installed eth:// integration (the package orivon.ethfs) over the
// Ethereum node the person put first, and every byte is held against the address that names it. The node is a page (test/apps/integrations/node-pages/eth/) that holds the code of a small chain, and the files
// on it are made by the library that stores them (src/packages/ethfs/integration/library/), so nothing here is written by hand:
//   - with no Ethereum node on, an `eth://` address says it cannot be checked and shows nothing, and Health says the row needs an Ethereum node;
//   - with the node first, `eth://0x<pointer>` loads the page, shown as itself, and a `.eth` name loads one from its `content.ethfs` record and
//     from an `eth://` contenthash, a file gzipped as the web uploader writes it included;
//   - every read of code is pinned to the one block the node reported, and the node is asked for the code of the file and of each chunk;
//   - a chunk the node changed is refused, never shown, and the name's next record (a site on IPFS) loads, with the site info naming the
//     EthFS row as tried first, and the integration that could not load the file (a problem a protocol integration reports is the integration's
//     word that it could not, never that its source sent data that failed its check);
//   - an address no file is stored at is "Nothing here".
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ethfs/e2e/e2e-ethfs-loading.test.ts
import { bytesToHex, toHex } from 'viem'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { encodeUpload } from '../integration/library/encoding.js'
import { formatEthUrl } from '../integration/library/eth-url.js'
import { FakeChain } from '../integration/library/tests/chain.test-helpers.js'
import { ETHFS_ADDRESS, ETHFS_DECLARATION, ETHFS_NAME, ETHFS_ROW_ID } from '../integration/declaration.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, evaluateRetrying, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../../../../test/support/e2e-helpers.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchPhase, profileOf, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { tracing } from '../../../../test/web3/reask-support.js'
import { ethNodePageSiteFiles } from '../../../../test/apps/integrations/node-pages/eth-site.mjs'
import { seam } from '../../../../test/integrations/channel-support.js'

const NODE_NAME = 'Chain node'
/** The "Load sites from" row the eth:// integration declares: its name on the loading page and its place in the registry. */
const ETHFS_SOURCE = ETHFS_DECLARATION.loadRows?.[0]?.source ?? ''
const ETHFS_ROW = `${ETHFS_ROW_ID}@ethfs`
const HEAD = 19_000_000
const LOAD_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 14

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body data-chain="${title}">${title}</body>`
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The files a spec stores, each on a chain that holds them as the FileStore does, and the code the node page answers for the whole chain. */
function storedChain (): {
  readonly plain: string
  readonly recorded: string
  readonly gzipped: string
  readonly twin: string
  readonly codes: Record<string, string>
  readonly chunksOfPlain: number
} {
  const chain = new FakeChain()
  // The chunks are 40 bytes, so each file is several of them and a read has to put them together.
  const before = (): Set<string> => new Set(chain.codes.keys())
  const plainUpload = encodeUpload(bytes(page('on chain')), 'on-chain.html')
  const startPlain = before()
  const plain = chain.addText(plainUpload.filename, plainUpload.content, 40)
  const chunksOfPlain = [...chain.codes.keys()].filter((address) => !startPlain.has(address) && address !== plain).length
  // The file a name's record names has a title of its own, so the tab that still shows the typed address's page is never taken for it.
  const recordedUpload = encodeUpload(bytes(page('on chain by record')), 'on-chain-record.html')
  const recorded = chain.addText(recordedUpload.filename, recordedUpload.content, 40)
  const gzUpload = encodeUpload(bytes(page('on chain gzipped')), 'on-chain-gz.html', { gzip: true })
  const gzipped = chain.addText(gzUpload.filename, gzUpload.content, 40)
  const twinUpload = encodeUpload(bytes(page('on chain twin')), 'on-chain-twin.html')
  const startTwin = before()
  const twin = chain.addText(twinUpload.filename, twinUpload.content, 40)
  const codes: Record<string, string> = Object.fromEntries([...chain.codes].map(([address, code]) => [address, bytesToHex(code)]))
  // The node changes one chunk of the twin: a byte of its code, under the address the original is at.
  const chunk = [...chain.codes.keys()].find((address) => !startTwin.has(address) && address !== twin)!
  const altered = Uint8Array.from(chain.codes.get(chunk)!)
  altered[altered.length - 1] = altered[altered.length - 1]! ^ 0xff
  codes[chunk] = bytesToHex(altered)
  return { plain, recorded, gzipped, twin, codes, chunksOfPlain }
}

interface NodeState { readonly codes: ReadonlyArray<{ address: string, block: string }>, readonly blocks: readonly string[] }

/** The site info's text, where it says which row loaded the page and which were tried first. */
async function siteInfoText (app: ElectronApplication, chrome: Page): Promise<string> {
  const popupOf = (): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => popupOf() !== undefined, 5_000)) throw new Error('the site info did not open')
  const popup = popupOf()!
  await waitFor(async () => (await popup.evaluate(() => document.body.innerText)).includes('Loaded from'), 8_000)
  const text = await popup.evaluate(() => document.body.innerText)
  await chrome.click('#web3-score-btn')
  await waitFor(() => popupOf() === undefined, 5_000)
  await chrome.waitForTimeout(400)
  return text
}

it('[app:eth-address-loads-a-file-from-ethereum] loads a file stored on Ethereum from its eth:// address and from a name\'s records through the node the person put first, pins every read to one block, and refuses a chunk the node changed', async () => {
  await runPhase('ethfs-loading', async (record) => {
    const check = tracing(record)
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      const chain = storedChain()
      const table = { head: HEAD, gateways: [], calls: {}, codes: chain.codes }
      const url = (pointer: string): string => formatEthUrl(pointer)
      check(`the page is stored in several chunks (${String(chain.chunksOfPlain)})`, chain.chunksOfPlain >= 2)

      rig = await startRig({ node: await withDeclaredTree(ethNodePageSiteFiles({ uses: [], table })), fallback: { 'index.html': page('twin fallback') } }, {})
      const NODE_ORIGIN = `https://${rig.gateway.roots['node']!}.ipfs.orivon`
      const NODE = integrationPrincipal(NODE_ORIGIN, 'node') ?? ''
      app = await launchPhase(rig, {
        names: {
          'record.eth': { 'content.ethfs': url(chain.recorded) },
          'hash.eth': { contenthash: url(chain.gzipped) },
          'twin.eth': { contenthash: url(chain.twin), 'content.ipfs': 'fallback' }
        }
      })
      const running = app
      const chrome = findChrome(running)
      await stubNativeDialogs(running)
      const userData = profileOf(running)

      // No Ethereum node is on (the light client is not part of a test build), so there is nothing to read the file from.
      await clickAddressBarRetrying(chrome, url(chain.plain))
      check('with no Ethereum node on, the address says it cannot be checked and shows nothing', (await waitForTab(chrome, { title: 'Cannot check this site right now' }, LOAD_TIMEOUT_MS)).ok)

      // The row says what it is missing.
      const health = await openIntegrations(running, chrome, '/health')
      const words = health.locator(`.health-card[data-id="${ETHFS_ROW}"] .card-words`)
      check('and Health says the EthFS row needs an Ethereum node', await waitFor(async () => ((await words.textContent().catch(() => '')) ?? '').includes('no Ethereum node'), 20_000))

      // The node is installed, as the person is asked to, and put first.
      await running.evaluate((_, address) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(address as string) }, `${NODE_ORIGIN}/`)
      const question = await waitQuestion(running, 90_000)
      await question.waitForSelector('.q:not(.arming)')
      check('the node is offered by name', (await readQuestion(question)).title === `Add ${NODE_NAME} to your browser?`)
      await answerQuestion(running, 'Add to browser')
      const row = await waitFor(() => readInstalledEntries(userData).some((entry) => entry.id === `${NODE_ORIGIN}#node`), 90_000)
      check('and added', row)
      const entry = readInstalledEntries(userData).find((each) => each.id === `${NODE_ORIGIN}#node`)
      const placed = await seam<{ ok: boolean, reason?: string }>(running, 'place', `${NODE_ORIGIN}#node`, entry?.key ?? '', 0)
      check(`it is first among the providers of Ethereum (${JSON.stringify(placed)})`, entry !== undefined && placed.ok)

      // The address loads the page, and is shown as itself.
      await clickAddressBarRetrying(chrome, url(chain.plain))
      const typed = await waitForTab(chrome, { title: 'on chain' }, LOAD_TIMEOUT_MS)
      check(`the typed address loads the page, shown as ${url(chain.plain)}/ (${JSON.stringify(typed)})`, typed.ok && (typed as unknown as { info?: { address?: string } }).info?.address === `${url(chain.plain)}/`)
      // The tab the address opened while no node answered still shows its error page at this origin, so every view of it is asked.
      const served: Array<string | undefined> = []
      for (const view of running.windows().filter((each) => each.url() === `https://${chain.plain}.eth.orivon/`)) served.push(await evaluateRetrying(view, () => document.body?.dataset['chain']))
      check(`and serves it at the origin of its pointer (${JSON.stringify(served)})`, served.includes('on chain'))
      const typedInfo = await siteInfoText(running, chrome)
      // A typed address is a page the integration serves for the scheme it claims: the site info says "Served by" that integration, with the address and what the mount reads, and no load row (docs/architecture/integrations.md, "The trust of a page a claimed scheme serves").
      const servedWords = typedInfo.replaceAll('\n', ' | ')
      check(`the site info says the eth:// integration served it, with the address and what the mount reads, and names no load row (${servedWords.slice(0, 1800)})`, servedWords.includes('Served by') && servedWords.includes(ETHFS_NAME) && servedWords.includes(url(chain.plain)) && servedWords.includes(`ethfs:${chain.plain.slice(2)}`) && !servedWords.includes('Loaded from'))

      // A name loads it from its `content.ethfs` record, and a file gzipped as the web uploader writes it from an `eth://` contenthash.
      await clickAddressBarRetrying(chrome, 'record.eth')
      const recordLoaded = await waitForTab(chrome, { title: 'on chain by record' }, LOAD_TIMEOUT_MS)
      check(`a name loads the file its content.ethfs record names (${JSON.stringify(recordLoaded)})`, recordLoaded.ok)
      await clickAddressBarRetrying(chrome, 'hash.eth')
      const gz = await waitForTab(chrome, { title: 'on chain gzipped' }, LOAD_TIMEOUT_MS)
      check(`a name loads a gzipped file from its eth:// contenthash (${JSON.stringify(gz)})`, gz.ok)

      // A chunk the node changed is refused, and the name's next record loads.
      await clickAddressBarRetrying(chrome, 'twin.eth')
      check('a chunk the node changed is not shown, and the next record of the name loads', (await waitForTab(chrome, { title: 'twin fallback' }, LOAD_TIMEOUT_MS)).ok)
      const fallbackInfo = await siteInfoText(running, chrome)
      // A mount problem a protocol integration reports (`PROTOCOL_0_1`) is never a fault of its source (`sourceFault` is false for each kind), so the line says the row could not load it, in the integration's name, for the file the node changed.
      const triedFirst = fallbackInfo.replaceAll('\n', ' | ')
      check(`the site info names the EthFS row as tried first, as unable to load the file the node changed (${triedFirst.slice(0, 1800)})`, fallbackInfo.includes('Tried first') && fallbackInfo.includes(`${ETHFS_SOURCE} could not load it: ${ETHFS_NAME} from ${ETHFS_ADDRESS} cannot load ${url(chain.twin)}`))

      // An address no file is stored at.
      await clickAddressBarRetrying(chrome, url('0x00000000000000000000000000000000000000e1'))
      check('an address no file is stored at is Nothing here', (await waitForTab(chrome, { title: 'Nothing here' }, LOAD_TIMEOUT_MS)).ok)

      // What the node was asked: the newest block, and the code at that block alone.
      const state = await seam<NodeState>(running, 'call', NODE, 'nodeState')
      const head = toHex(HEAD)
      check(`the node was asked for the newest block (${String(state.blocks.length)} times)`, state.blocks.length > 0)
      check(`and for code (${String(state.codes.length)} reads), every read at the one block it reported (${head})`, state.codes.length > 0 && state.codes.every((each) => each.block === head))
      check('including the file and each chunk of the page', new Set(state.codes.map((each) => each.address)).size >= chain.chunksOfPlain + 1)
      check('and the file whose chunk it changed', state.codes.some((each) => each.address === chain.twin))
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
