// What a page gets from WEB3_SCORE_0_1 through orivon.use, from a real page in the real shell: the name of the Web3 Score provider
// the person chose and the Website level it judged for an `ipfs://` address or a `.eth` name, counted at a name only as the
// evaluation allows, and level null (still naming the provider) for anything the provider cannot judge. With no provider chosen
// the answer is null for both and nothing is asked of any provider. The provider is a static server on loopback and the `.eth` names
// resolve through the fixture gateway, so nothing leaves the machine; its log proves it was asked for buckets and never for a site.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-web3-score.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Server } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { bucketOf, listen, namesNoPage, shippedSourceBuckets } from '../web3/score-provider-support.js'
import { openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'

const CODE = 'WEB3_SCORE_0_1'
const PROVIDER_NAME = 'Code door provider'
const SCORED_ETH_LEVEL = 4
const SCORED_IPFS_LEVEL = 3
const LISTED_NAME = 'listed.eth'
const SCORED = { provider: PROVIDER_NAME }

const page = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })

let gateway: Awaited<ReturnType<typeof startFixtureGateway>>
let provider: { server: Server, port: number }
let env: Record<string, string>
const asked: string[] = []
const servers: AppServer[] = []
const launched: ElectronApplication[] = []

beforeAll(async () => {
  gateway = await startNamedGateway({ ipfsScored: page('ipfs scored'), ethScored: page('eth scored'), ipfsPlain: page('ipfs plain'), ethNamed: page('eth named') })
  const roots = gateway.roots
  const entries = [
    { id: `cid:${roots['ipfsScored']!}`, level: SCORED_IPFS_LEVEL },
    { id: `cid:${roots['ethScored']!}`, level: SCORED_ETH_LEVEL },
    { id: `cid:${roots['ethNamed']!}`, level: SCORED_ETH_LEVEL, names: [LISTED_NAME] }
  ]
  const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })]])
  for (const { id } of entries) {
    const bucket = bucketOf(id)
    files.set(`/score/website/${bucket}.json`, JSON.stringify({
      standard: 'orivon-web3-score/1',
      subject: 'website',
      bucket,
      entries: entries.filter((entry) => bucketOf(entry.id) === bucket).map((entry) => ({ id: entry.id, name: 'Fixture site', evaluated: '2026-10-05', trustlessity: { level: entry.level, privacy: false }, ...(entry.names === undefined ? {} : { names: entry.names }) }))
    }))
  }
  provider = await listen((req, res) => {
    asked.push(req.url ?? '')
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  env = {
    ORIVON_TEST_ETH_FIXTURES: JSON.stringify({
      'scored.eth': `ipfs://${roots['ethScored']!}`,
      'plain.eth': `ipfs://${roots['ipfsPlain']!}`,
      [LISTED_NAME]: `ipfs://${roots['ethNamed']!}`,
      'copy.eth': `ipfs://${roots['ethNamed']!}`
    }),
    ...ipfsGatewayEnv(gateway)
  }
}, 60_000)

afterAll(async () => {
  for (const app of launched) await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  await gateway.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function launch (chosen: boolean): Promise<{ app: ElectronApplication, chrome: Page }> {
  const shell = await launchShell({
    env,
    ...(chosen && {
      seedProfile: async (dir: string) => {
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
      }
    })
  })
  launched.push(shell.app)
  await stubNativeDialogs(shell.app)
  expect(await verifierListening(shell.app)).toBe(true)
  return shell
}

it('[app:web3-score-code-answers] answers the chosen provider\'s name and the Website level it judged for an ipfs:// address or a .eth name, counted at a name only as the evaluation allows, and level null for what it cannot judge', async () => {
  const { app, chrome } = await launch(true)
  try {
    await firstTest(app, chrome)
  } finally {
    await closeElectron(app).catch(() => {})
    launched.splice(launched.indexOf(app), 1)
  }
}, QA_TEST_TIMEOUT_MS * 2)

async function firstTest (app: ElectronApplication, chrome: Page): Promise<void> {
  const { site, view } = await openSite(app, chrome, 'score-code', [{ code: CODE, groups: ['read'] }])
  servers.push(site)
  const roots = gateway.roots
  const run = await runCode(site, view, CODE, [
    { fn: 'websiteScore', args: [`ipfs://${roots['ipfsScored']!}/index.html`] },
    { fn: 'websiteScore', args: ['https://scored.eth/page'] },
    { fn: 'websiteScore', args: ['scored.eth'] },
    { fn: 'websiteScore', args: [LISTED_NAME] },
    { fn: 'websiteScore', args: ['copy.eth'] },
    { fn: 'websiteScore', args: [`ipfs://${roots['ethNamed']!}`] },
    { fn: 'websiteScore', args: [`ipfs://${roots['ipfsPlain']!}`] },
    { fn: 'websiteScore', args: ['plain.eth'] },
    { fn: 'websiteScore', args: ['https://example.com/'] },
    { fn: 'websiteScore', args: ['not an address'] },
    { fn: 'websiteScore', args: [42] }
  ])

  expect(run.functions).toEqual(['websiteScore'])
  const level = (value: number | null): { ok: true, value: { provider: string, level: number | null } } => ({ ok: true, value: { ...SCORED, level: value } })
  expect(run.steps).toEqual([
    level(SCORED_IPFS_LEVEL),
    level(SCORED_ETH_LEVEL),
    level(SCORED_ETH_LEVEL),
    // The evaluation lists listed.eth, so the level counts there; copy.eth points at the same files and is not listed, so it does not borrow it, while the files' own address does count.
    level(SCORED_ETH_LEVEL),
    level(null),
    level(SCORED_ETH_LEVEL),
    level(null),
    level(null),
    level(null),
    level(null),
    { ok: false, code: 'invalid' }
  ])

  // The provider was asked for its description and for buckets, never for the address of a site.
  const sourceBuckets = await shippedSourceBuckets()
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.filter((url) => !namesNoPage(url, sourceBuckets))).toEqual([])
  const named = Object.values(roots).flatMap((root) => [root, root.slice(-12)])
  expect(asked.filter((url) => named.some((part) => url.includes(part)) || url.includes('eth'))).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}

it('answers provider null and level null when no Web3 Score provider is chosen, and asks no provider', async () => {
  const before = asked.length
  const { app, chrome } = await launch(false)
  const { site, view } = await openSite(app, chrome, 'score-code-none', [{ code: CODE, groups: ['read'] }])
  servers.push(site)
  const run = await runCode(site, view, CODE, [
    { fn: 'websiteScore', args: [`ipfs://${gateway.roots['ipfsScored']!}`] },
    { fn: 'websiteScore', args: ['scored.eth'] }
  ])
  const nothing = { ok: true, value: { provider: null, level: null } }
  expect(run.steps).toEqual([nothing, nothing])
  expect(asked.length).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
