// A network node a site offers that provides BOLTZ_NET_0_1, a code only the browser's own payments call, in the real shell: the install
// question lists the grant to answer the browser's own payments (required, with what the node learns under it), the node's own
// page shows it, and the node is a row among the providers of its code. It answers the browser's own call once the person puts it
// first, with the request it was meant to get, and never answers a site: a site's ask is the ask for a code nothing defines, however
// the node is placed. The node's page reaches a Boltz API on the name its `https.connect` pattern holds, over https, through the integration test
// seam (test/support/integration-servers.ts); the Boltz node the profile added at its first start answers from a second mock on loopback, under
// the name its own pattern holds.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-node-browser-calls.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import type { Routed } from '../../src/main/dev/dev-integration-calls.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { CLAIM_KEY, KNOWN_SWAP, MAX_SATS, MINER_FEE, MIN_SATS, PAIR_HASH, SWAP_ADDRESS, startBoltzMock } from '../support/devnets/boltz-mock.js'
import { serverIdentity } from '../support/integration-servers.js'
import { ipfsGatewayEnv } from '../support/ipfs-gateway-names.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { boltzNodeSiteFiles } from '../apps/integrations/node-pages/boltz-site.mjs'
import { seam } from './channel-support.js'
import { askUseTracked, openSite, readRows } from './code-support.js'
import { outcome, rowIds, startInstall } from './install-seam-support.js'

const CODE = 'BOLTZ_NET_0_1'
const DECLARED = 'boltz.declared.test'
/** The server the Boltz node of the first start holds a pattern for. */
const SHIPPED = 'api.boltz.exchange'
/** What the installed node declares: the one server it reaches, as the pattern the person is asked about and the broker holds it to. */
const CAPABILITIES = { net: { https: { connect: [`${DECLARED}:443`] } } }
const GRANT_WORDS = 'Answers your browser\'s own payments'
const INVOICE = `lnbc1${'q'.repeat(60)}`
const REFUND_KEY = `03${'22'.repeat(32)}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A call the browser's own code makes to the code, below the router's page door: what its payments do. */
const ask = async (app: ElectronApplication, fn: string, ...args: unknown[]): Promise<Routed> => await seam<Routed>(app, 'routed', { code: CODE, fn, args, timeoutMs: 20_000 })
const valueOf = (answer: Routed): Record<string, unknown> => {
  if (!answer.ok) throw new Error(`the call failed: ${answer.code}`)
  return answer.value as Record<string, unknown>
}

it('[app:integration-node-answers-the-browsers-own-calls] an installed node that provides BOLTZ_NET_0_1 is asked for the grant to answer the browser\'s own payments, answers them once it is first in order, and never answers a site', async () => {
  await runPhase('node-browser-calls', async (check) => {
    const identity = serverIdentity([DECLARED, SHIPPED])
    const shipped = await startBoltzMock({ tls: identity })
    const hosted = await startBoltzMock({ tls: identity })
    const rig = await startRig({ node: await withDeclaredTree(boltzNodeSiteFiles({ boltz: `https://${DECLARED}`, capabilities: CAPABILITIES })) }, {})
    let app: ElectronApplication | undefined
    try {
      const ORIGIN = `https://${rig.gateway.roots['node']!}.ipfs.orivon`
      const ID = `${ORIGIN}#node`
      // The node's site is read through the fixture gateway, which shares the launch's one map of servers with the two mocks.
      app = await launchPhase(rig, { names: {}, env: identity.env({ [`${DECLARED}:443`]: hosted.port, [`${SHIPPED}:443`]: shipped.port }, ipfsGatewayEnv(rig.gateway)) })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const chrome = findChrome(app)

      // The install question: the grant is a required row of its own, at the payment's risk, and says what the node learns.
      await startInstall(app, ORIGIN)
      const panel = await waitQuestion(app, 90_000)
      await panel.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(panel)
      const rows = await readRows(panel)
      const row = rows.find((each) => each.words === GRANT_WORDS)
      check(`the question names the node (${asked.title})`, asked.title === 'Add Boltz node to your browser?')
      check(`it lists the grant to answer the browser's own payments, Required (${JSON.stringify(rows.map((each) => each.words))})`, row !== undefined && row.tag === 'Required')
      check(`at the risk of a payment (${row?.risk})`, row?.risk.toLowerCase().includes('medium') === true)
      check(`with the lines of what the module says the node learns under it (${row?.detail})`, row !== undefined && row.detail.includes('It learns the invoice, so who is paid and how much') && row.detail.includes('It learns that the browser prices a Lightning payment') && row.detail.includes('It learns that the browser follows a swap, and its id'))
      check(`the node is not added while the question is open (${JSON.stringify(rowIds(userData))})`, !rowIds(userData).includes(ID))
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`it is added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 1)
      const record = readStoredGrants(userData).find((candidate) => candidate.declarationId === 'node')
      check(`its record holds the grant, required and on (${JSON.stringify(record?.grants)})`, record?.grants.some((grant) => grant.id === 'browser-calls' && !grant.optional && grant.on) === true)

      // Its own page shows the grant as the question did.
      const page = await openIntegrations(app, chrome, entryPath(ID))
      await page.waitForSelector('#section-grants .row')
      const shown = (await page.locator('#section-grants .row').allTextContents()).map((text) => text.trim())
      const own = shown.find((text) => text.startsWith(GRANT_WORDS))
      check(`the node's page shows it (${JSON.stringify(shown)})`, own !== undefined && own.includes('Required') && own.includes('It learns the invoice, so who is paid and how much'))

      // A new row lands below the node of the first start: the browser's own payments are answered by it until the person moves another above it.
      const first = valueOf(await ask(app, 'pairs'))
      check(`the node of the first start answers first (${JSON.stringify(first)})`, first['hash'] === PAIR_HASH && shipped.requests.length === 1 && shipped.requests[0]?.host === SHIPPED && hosted.requests.length === 0)

      // Placed first, the installed node answers the browser's own call, over https under the name its pattern holds.
      const entry = readInstalledEntries(userData).find((each) => each.id === ID)
      const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', ID, entry?.key ?? '', 0)
      check(`it is moved to the first place (${JSON.stringify(placed)})`, placed.ok)
      const pair = valueOf(await ask(app, 'pairs'))
      check(`the installed node answers the pair (${JSON.stringify(pair)})`, pair['hash'] === PAIR_HASH && pair['minimalSats'] === MIN_SATS && pair['maximalSats'] === MAX_SATS && pair['feeMilliPercent'] === 100 && pair['minerFeeSats'] === MINER_FEE)
      check(`from the server its pattern names, under that name (${JSON.stringify(hosted.requests)})`, hosted.requests.length === 1 && hosted.requests[0]?.url === '/v2/swap/submarine' && hosted.requests[0].host === DECLARED && shipped.requests.length === 1)
      const made = valueOf(await ask(app, 'createSubmarine', { invoice: INVOICE, refundPublicKey: REFUND_KEY, pairHash: PAIR_HASH }))
      const posts = hosted.requests.filter((request) => request.method === 'POST')
      check(`it makes a swap with the invoice, the refund key and the pair hash and nothing else (${JSON.stringify(made)})`, made['address'] === SWAP_ADDRESS && made['claimPublicKey'] === CLAIM_KEY && posts.length === 1 && JSON.stringify(JSON.parse(posts[0]?.body ?? '{}')) === JSON.stringify({ from: 'BTC', to: 'BTC', invoice: INVOICE, refundPublicKey: REFUND_KEY, pairHash: PAIR_HASH }))
      check('and follows a swap it knows', JSON.stringify(valueOf(await ask(app, 'swapStatus', KNOWN_SWAP))) === JSON.stringify({ status: 'swap.created' }))
      const sent = hosted.requests.length
      const refused = await ask(app, 'createSubmarine', { invoice: 'not an invoice', refundPublicKey: REFUND_KEY, pairHash: PAIR_HASH })
      check(`a request the node refuses is a failed write to the router, \`timeout\`: the swap may have been made, so no other provider is handed it, and the service never sees it (${JSON.stringify(refused)})`, !refused.ok && refused.code === 'timeout' && hosted.requests.length === sent)

      // A site cannot reach the node, placed first or not: its ask for the code is the ask for a code nothing defines.
      const before = { hosted: hosted.requests.length, shipped: shipped.requests.length }
      const { site, view } = await openSite(app, chrome, 'boltz-site')
      try {
        const tracked = askUseTracked(site, view, [CODE])
        const question = await waitQuestion(app)
        await question.waitForSelector('.q:not(.arming)')
        const siteRows = await readRows(question)
        check(`the site's question is the one for a code this browser does not describe (${JSON.stringify(siteRows.map((each) => each.words))})`, siteRows.length === 1 && siteRows[0]?.words === `Use ${CODE}, a standard this browser does not describe`)
        await answerQuestion(app, 'Allow on this site')
        const outcomeOfAsk = await tracked.outcome
        check(`the page is answered null (${JSON.stringify(outcomeOfAsk)})`, JSON.stringify(outcomeOfAsk) === JSON.stringify({ handles: [null] }))
        check('and the question is gone', await questionGone(app))
      } finally {
        await site.close()
      }
      check(`neither node was asked (${JSON.stringify({ hosted: hosted.requests.length, shipped: shipped.requests.length })})`, hosted.requests.length === before.hosted && shipped.requests.length === before.shipped)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      await hosted.close()
      await shipped.close()
      identity.close()
    }
  })
}, TEST_TIMEOUT_MS)
