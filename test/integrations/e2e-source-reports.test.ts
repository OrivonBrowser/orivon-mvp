// A page shows no more trust than the source that loaded it. A `.eth` name whose content a Web3 Score provider judged Level 4 shows Level 4
// when a built-in row (the IPFS gateways) loaded it, and no more than its source's level when an installed integration's row did: the level a
// provider rated that source at (here Level 3), or Level 2 for a source nobody rated. The Web3 Score page says why, and the shield's label says
// the level is capped by its source. The sources are fixtures: the gateways row is a plain gateway on loopback, each installed source a TLS
// gateway on loopback (a test build lets an endpoint be on this computer, and Chromium is told to trust that gateway's key), and the provider
// a static server on loopback whose connection bucket rates one of the two installed sources.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-source-reports.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { loadingSource } from '../../src/main/integrations/builtins/loading.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { installedRow, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { bucketFile, bucketOf, listen, readScore } from '../web3/score-provider-support.js'

const PROVIDER_NAME = 'Source e2e provider'
const RATED_HASH = 'sha256:' + '7f'.repeat(32)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 16 + APP_CLOSE_RACE_MS * 2 + 180_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const site = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })

type Score = Awaited<ReturnType<typeof readScore>>

/** Reads the shield and the Web3 Score page until the page text says `wanted`: the first read can come before the provider answered. */
async function readUntil (app: ElectronApplication, level: string, wanted: string): Promise<Score> {
  let last = await readScore(app, level)
  for (let attempt = 0; attempt < 8 && !last.text.includes(wanted); attempt += 1) last = await readScore(app, level)
  return last
}

/** A connection evaluation of `id` at `level`, in the bucket file a provider serves for it. */
const connectionFile = (id: string, level: number): string => JSON.stringify({
  standard: 'orivon-web3-score/1', subject: 'connection', bucket: bucketOf(id), entries: [{ id, name: 'Rated mirror', evaluated: '2026-10-05', trustlessity: { level } }]
})

it('caps the level of a page at its source: its own through a built-in row, the level a provider rated an installed source at, and Level 2 for one nobody rated', async () => {
  await runPhase('source-reports', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-source-reports-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const gateways = await startFixtureGateway({ builtin: site('built-in page') })
    const rated = await startFixtureGateway({ viaRated: site('rated page') }, { tls })
    const unrated = await startFixtureGateway({ viaUnrated: site('unrated page') }, { tls })
    const ratedDeclaration: Integration = { type: 'data-gathering', id: 'rated', name: 'Rated mirror', records: ['ipfs'], endpoint: rated.url }
    const unratedDeclaration: Integration = { type: 'data-gathering', id: 'unrated', name: 'Example mirror', records: ['ipfs'], endpoint: unrated.url }

    const judged = [
      { id: `cid:${gateways.roots['builtin']!}`, level: 4 },
      { id: `cid:${rated.roots['viaRated']!}`, level: 4 },
      { id: `cid:${unrated.roots['viaUnrated']!}`, level: 4 }
    ]
    const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })]])
    for (const { id, level } of judged) files.set(`/score/website/${bucketOf(id)}.json`, bucketFile(id, level))
    files.set(`/score/connection/${bucketOf(RATED_HASH)}.json`, connectionFile(RATED_HASH, 3))
    const asked: string[] = []
    const provider = await listen((req, res) => {
      asked.push(req.url ?? '')
      const body = files.get(req.url ?? '')
      if (body === undefined) res.writeHead(404).end()
      else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
    })

    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER, `--ignore-certificate-errors-spki-list=${tls.spki}`],
        seedProfile: async (profile: string) => {
          seedInstalled(profile, [installedRow(ratedDeclaration, 'ipfs'), installedRow(unratedDeclaration, 'ipfs')], [], loadingSource())
          seedGrant(profile, ratedDeclaration, { bundleHash: RATED_HASH })
          await mkdir(profile, { recursive: true })
          await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
        },
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({
            'builtin.eth': `ipfs://${gateways.roots['builtin']!}`,
            'rated.eth': `ipfs://${rated.roots['viaRated']!}`,
            'unrated.eth': `ipfs://${unrated.roots['viaUnrated']!}`
          }),
          ORIVON_TEST_IPFS_GATEWAYS: gateways.url,
          ORIVON_TEST_DOH: `${gateways.url}/dns-query`,
          ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1'
        }
      })

      await navigateToFixture(app, 'https://builtin.eth/', 'built-in page')
      const own = await readUntil(app, '4', 'judged by')
      check(`a page a built-in row loaded shows the Level 4 the provider judged (${own.level})`, own.level === '4' && own.heading === 'Website level 4')
      check('and neither its label nor its page speaks of a cap', !own.label.includes('capped') && !own.text.includes('Capped at'))

      await navigateToFixture(app, 'https://rated.eth/', 'rated page')
      const cappedRated = await readUntil(app, '3', 'Capped at Level 3')
      check(`a page an installed source loaded shows no more than the level the provider rated that source at (${cappedRated.level})`, cappedRated.level === '3' && cappedRated.heading === 'Website level 3')
      check(`the Web3 Score page says why (${cappedRated.text.slice(0, 400).replaceAll('\n', ' | ')})`, cappedRated.text.includes('Capped at Level 3: loaded through IPFS Rated mirror, which is rated Level 3.'))
      check(`the shield's label says the level is capped by its source (${cappedRated.label})`, cappedRated.label.includes('capped by its source (IPFS Rated mirror)'))

      await navigateToFixture(app, 'https://unrated.eth/', 'unrated page')
      const cappedUnrated = await readUntil(app, '2', 'Capped at Level 2')
      check(`a page a source nobody rated loaded shows Level 2 (${cappedUnrated.level})`, cappedUnrated.level === '2' && cappedUnrated.heading === 'Website level 2')
      check(`and the page says the source is not rated (${cappedUnrated.text.slice(0, 400).replaceAll('\n', ' | ')})`, cappedUnrated.text.includes('Capped at Level 2: loaded through IPFS Example mirror, which is not rated by any Web3 Score provider.'))
      check(`the shield's label says the level is capped by its source (${cappedUnrated.label})`, cappedUnrated.label.includes('capped by its source (IPFS Example mirror)'))

      check(`the provider was asked for the rated source's connection bucket (${asked.join(', ')})`, asked.includes(`/score/connection/${bucketOf(RATED_HASH)}.json`))
      expect([own.level, cappedRated.level, cappedUnrated.level]).toEqual(['4', '3', '2'])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await new Promise<void>((resolve) => { (provider.server as Server).close(() => { resolve() }); provider.server.closeAllConnections() })
      await gateways.close()
      await rated.close()
      await unrated.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
