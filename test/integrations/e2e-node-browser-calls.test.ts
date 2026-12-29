// A network node a site offers that provides SEPOLIA_NET_0_1, a code only the browser's own calls reach, in the real shell: the install
// question lists the grant to answer them (required, with what the node learns under it), the node's own page shows it, and the node
// is a row among the providers of its code, below the one the profile added at its first start. It answers the browser's own call
// once the person puts it first, and never answers a site: a site's ask is the ask for a code nothing defines, however the node is
// placed. The node's page reaches a JSON-RPC service on the name its `https.connect` pattern holds, over https, through the
// integration test seam (test/support/integration-servers.ts).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-node-browser-calls.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import type { Routed } from '../../src/main/dev/dev-integration-calls.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { entryProvides } from '../../src/integrations/dependency-graph.js'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { serverIdentity } from '../support/integration-servers.js'
import type { ServerIdentity } from '../support/integration-servers.js'
import { ipfsGatewayEnv } from '../support/ipfs-gateway-names.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { sepoliaNodeSiteFiles } from '../apps/integrations/node-pages/sepolia-site.mjs'
import { seam } from './channel-support.js'
import { askUseTracked, openSite, readRows } from './code-support.js'
import { outcome, rowIds, startInstall } from './install-seam-support.js'

const CODE = 'SEPOLIA_NET_0_1'
const DECLARED = 'sepolia.declared.test'
/** What the installed node declares: the one server it reaches, as the pattern the person is asked about and the broker holds it to. */
const CAPABILITIES = { net: { https: { connect: [`${DECLARED}:443`] } } }
const GRANT_WORDS = 'Answers your browser\'s own payments'
const HEAD = 4242
const SENT_ID = `0x${'cd'.repeat(32)}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000

/** The service the node reaches, over https under its declared name, recording what was asked. */
async function startService (identity: ServerIdentity): Promise<{ port: number, requests: Array<{ method: string, host: string }>, close: () => Promise<void> }> {
  const requests: Array<{ method: string, host: string }> = []
  const server = createServer({ cert: identity.cert, key: identity.key }, (request, response) => {
    response.setHeader('access-control-allow-origin', '*')
    response.setHeader('access-control-allow-headers', 'content-type')
    if (request.method === 'OPTIONS') { response.writeHead(204).end(); return }
    let body = ''
    request.on('data', (chunk: Buffer) => { body += chunk.toString() })
    request.on('end', () => {
      const method = (JSON.parse(body) as { method: string }).method
      requests.push({ method, host: request.headers.host ?? '' })
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: method === 'eth_blockNumber' ? `0x${HEAD.toString(16)}` : SENT_ID }))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, requests, close: async () => { server.closeAllConnections(); await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) } }
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A call the browser's own code makes to the code, below the router's page door: what its payments do. */
const ask = async (app: ElectronApplication, fn: string, ...args: unknown[]): Promise<Routed> => await seam<Routed>(app, 'routed', { code: CODE, fn, args, timeoutMs: 20_000 })
const valueOf = (answer: Routed): unknown => {
  if (!answer.ok) throw new Error(`the call failed: ${answer.code}`)
  return answer.value
}

it('[app:integration-node-answers-the-browsers-own-calls] an installed node that provides SEPOLIA_NET_0_1 is asked for the grant to answer the browser\'s own payments, answers them once it is first in order, and never answers a site', async () => {
  await runPhase('node-browser-calls', async (check) => {
    const identity = serverIdentity([DECLARED])
    const hosted = await startService(identity)
    const rig = await startRig({ node: await withDeclaredTree(sepoliaNodeSiteFiles({ rpc: `https://${DECLARED}/`, capabilities: CAPABILITIES })) }, {})
    let app: ElectronApplication | undefined
    try {
      const ORIGIN = `https://${rig.gateway.roots['node']!}.ipfs.orivon`
      const ID = `${ORIGIN}#node`
      // The node's site is read through the fixture gateway, which shares the launch's one map of servers with the service.
      app = await launchPhase(rig, { names: {}, env: identity.env({ [`${DECLARED}:443`]: hosted.port }, ipfsGatewayEnv(rig.gateway)) })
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
      check(`the question names the node (${asked.title})`, asked.title === 'Add Sepolia node to your browser?')
      check(`it lists the grant to answer the browser's own payments, Required (${JSON.stringify(rows.map((each) => each.words))})`, row !== undefined && row.tag === 'Required')
      check(`at the risk of a payment (${row?.risk})`, row?.risk.toLowerCase().includes('medium') === true)
      check(`with the lines of what the module says the node learns under it (${row?.detail})`, row !== undefined && row.detail.includes('It learns the addresses, contracts and blocks the site asks about') && row.detail.includes('It learns the signed transaction, and so the address it comes from'))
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
      check(`the node's page shows it (${JSON.stringify(shown)})`, own !== undefined && own.includes('Required') && own.includes('It learns the signed transaction, and so the address it comes from'))

      // A new row lands below the one the profile added at its first start, until the person moves it above.
      const providing = readInstalledEntries(userData).filter((each) => entryProvides(each).includes(CODE))
      const entry = providing.find((each) => each.id === ID)
      check(`it stands below the node of the first start (${JSON.stringify(providing.map((each) => [each.id, each.order]))})`, entry !== undefined && providing.some((each) => each.id !== ID && each.order < entry.order))

      // Placed first, the installed node answers the browser's own call, over https under the name its pattern holds.
      const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', ID, entry?.key ?? '', 0)
      check(`it is moved to the first place (${JSON.stringify(placed)})`, placed.ok)
      const before = hosted.requests.length
      const head = valueOf(await ask(app, 'blockNumber'))
      check(`the installed node answers the block number (${String(head)})`, head === HEAD)
      check(`from the server its pattern names, under that name (${JSON.stringify(hosted.requests)})`, hosted.requests.length === before + 1 && hosted.requests.at(-1)?.method === 'eth_blockNumber' && hosted.requests.at(-1)?.host === DECLARED)
      const sentAt = hosted.requests.length
      const id = valueOf(await ask(app, 'sendRawTransaction', new Uint8Array([2, 1])))
      check(`it sends a transaction (${String(id)})`, id === SENT_ID && hosted.requests.length === sentAt + 1)
      const sent = hosted.requests.length
      const refused = await ask(app, 'sendRawTransaction', new Uint8Array())
      check(`a transaction the node refuses fails and the service never sees it (${JSON.stringify(refused)})`, !refused.ok && hosted.requests.length === sent)

      // A site cannot reach the node, placed first or not: its ask for the code is the ask for a code nothing defines.
      const asked2 = hosted.requests.length
      const { site, view } = await openSite(app, chrome, 'sepolia-site')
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
      check(`the node was not asked (${String(hosted.requests.length - asked2)})`, hosted.requests.length === asked2)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      await hosted.close()
      identity.close()
    }
  })
}, TEST_TIMEOUT_MS)
