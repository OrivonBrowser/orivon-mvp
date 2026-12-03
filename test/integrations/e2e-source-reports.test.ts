// A page shows no more trust than the source that loaded it, whether Orivon ships the source or an installed integration brought it. A `.eth`
// name whose content a Web3 Score provider judged Level 4 shows the level the provider rated its source at (Level 3 here), Level 2 for a source
// nobody rated, and Level 4 once its source is rated Level 4. The Web3 Score page says why, and the shield's label says the level is capped by its
// source. The sources are fixtures: the gateways row, which Orivon ships, is a plain gateway on loopback and is rated, and left unrated, by the
// provider's `integration` buckets under its registry row; each installed source is a TLS gateway on loopback (a test build lets an endpoint be on
// this computer, and Chromium is told to trust that gateway's key) rated through the provider's `integration` bucket of its declaration, as the row
// Orivon ships is, so it can be rated Level 4 as well. The provider is a static server on loopback. It holds back the built-in row's `integration` bucket the first time, though the page's own bucket
// answers at once: until it answers the shield says it is still checking, at Level 2 and with no word of a cap, and then shows the level by itself.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-source-reports.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { ENS_RESOLVER_ID } from '../../src/integrations/registry-model.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { loadingSource } from '../../src/main/integrations/builtins/loading.js'
import { loadEntryId } from '../../src/protocols/resolution/load-order.js'
import { integrationIdOf } from '../../src/trust/integration-subject.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, findChrome } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { installedRow, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { bucketFile, bucketOf, listen, readScore } from '../web3/score-provider-support.js'

const PROVIDER_NAME = 'Source e2e provider'
const GATEWAYS_ID = integrationIdOf({ kind: 'builtin', rowId: loadEntryId('ipfs-gateways') }) ?? ''
/** The name resolver that answers every `.eth` name here: a page opened from its record rests on it as on the source that fetched the files, so the provider rates it Level 4 and the sources alone set the levels this spec reads. */
const ENS_ID = integrationIdOf({ kind: 'builtin', rowId: ENS_RESOLVER_ID }) ?? ''
/** How long the provider's files are kept before they are asked for again: short, so a verdict the test changes is read on the next load. */
const FILES_KEPT_MS = 1_000
/** How long the provider holds back a file it is told to: longer than the 3 s a page's trust waits for the providers. */
const HELD_BACK_MS = 4_500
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

/** An evaluation of the integration `id` at `level`, in the `integration` bucket file a provider serves for it. */
const integrationFile = (id: string, level: number, name = 'Public gateways'): string => JSON.stringify({
  standard: 'orivon-web3-score/1', subject: 'integration', bucket: bucketOf(id), entries: [{ id, name, evaluated: '2026-11-12', trustlessity: { level } }]
})

it('caps the level of a page at its source, built in or installed: the level a provider rated it at, Level 2 for one nobody rated, and no cap for one rated Level 4', async () => {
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
    // An installed source that is only its declaration is filed under the hash of it, as the integration it is.
    const ratedId = integrationIdOf({ kind: 'declaration', hash: declarationHashOf(ratedDeclaration) }) ?? ''
    const ratedBucket = `/score/integration/${bucketOf(ratedId)}.json`
    files.set(ratedBucket, integrationFile(ratedId, 3, 'Rated mirror'))
    files.set(`/score/integration/${bucketOf(ENS_ID)}.json`, integrationFile(ENS_ID, 4, "Orivon's ENS resolver"))
    const asked: string[] = []
    const heldBack = new Set<string>()
    const provider = await listen((req, res) => {
      asked.push(req.url ?? '')
      const answer = (): void => {
        const body = files.get(req.url ?? '')
        if (body === undefined) res.writeHead(404).end()
        else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
      }
      if (heldBack.has(req.url ?? '')) setTimeout(answer, HELD_BACK_MS)
      else answer()
    })

    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER, `--ignore-certificate-errors-spki-list=${tls.spki}`],
        seedProfile: async (profile: string) => {
          seedInstalled(profile, [installedRow(ratedDeclaration, 'ipfs'), installedRow(unratedDeclaration, 'ipfs')], [], loadingSource())
          seedGrant(profile, ratedDeclaration)
          await mkdir(profile, { recursive: true })
          await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
        },
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({
            'builtin.eth': `ipfs://${gateways.roots['builtin']!}`,
            'rated.eth': `ipfs://${rated.roots['viaRated']!}`,
            'unrated.eth': `ipfs://${unrated.roots['viaUnrated']!}`
          }),
          ORIVON_TEST_SCORE_ANSWER_KEPT_MS: String(FILES_KEPT_MS),
          ORIVON_TEST_IPFS_GATEWAYS: gateways.url,
          ORIVON_TEST_DOH: `${gateways.url}/dns-query`,
          ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1'
        }
      })

      const live = app
      const chrome = findChrome(live)
      const bucket = `/score/integration/${bucketOf(GATEWAYS_ID)}.json`
      const reload = async (): Promise<void> => {
        await chrome.waitForTimeout(FILES_KEPT_MS + 500)
        await navigateToFixture(live, 'https://builtin.eth/', 'built-in page')
      }

      files.set(bucket, integrationFile(GATEWAYS_ID, 3))
      heldBack.add(bucket)
      await navigateToFixture(app, 'https://builtin.eth/', 'built-in page')
      const shieldNow = async (): Promise<{ level: string | null, label: string }> => await chrome.evaluate(() => ({
        level: document.querySelector('#web3-score-btn .web3-shield')?.getAttribute('data-level') ?? null,
        label: document.querySelector('#web3-score-btn')?.getAttribute('aria-label') ?? ''
      }))
      let checking = await shieldNow()
      for (let attempt = 0; attempt < 40 && !checking.label.includes('still checking'); attempt += 1) {
        await chrome.waitForTimeout(250)
        checking = await shieldNow()
      }
      check(`while the provider has yet to say how well the row is rated the shield says it is still checking, at Level 2 (${checking.level}, ${checking.label})`, checking.level === '2' && checking.label.includes('still checking'))
      check('and it speaks of no cap yet', !checking.label.includes('capped'))
      const arrived = await readUntil(app, '3', 'Capped at Level 3')
      check(`the shield then shows the level the provider rated the row at, with no new load (${arrived.level}, ${arrived.label})`, arrived.level === '3' && arrived.text.includes('Capped at Level 3: loaded through IPFS Public gateways, which is rated Level 3.'))

      heldBack.delete(bucket)
      files.delete(bucket)
      await reload()
      const builtinUnrated = await readUntil(app, '2', 'Capped at Level 2')
      check(`a page a built-in row loaded shows Level 2 while no provider rated that row (${builtinUnrated.level})`, builtinUnrated.level === '2' && builtinUnrated.heading === 'Website level 2')
      check(`and the page says the source is not rated (${builtinUnrated.text.slice(0, 400).replaceAll('\n', ' | ')})`, builtinUnrated.text.includes('Capped at Level 2: loaded through IPFS Public gateways, which is not rated by any Web3 Score provider.'))
      check(`the shield's label says the level is capped by its source (${builtinUnrated.label})`, builtinUnrated.label.includes('capped by its source (IPFS Public gateways)'))

      files.set(bucket, integrationFile(GATEWAYS_ID, 3))
      await reload()
      const builtinRated = await readUntil(app, '3', 'Capped at Level 3')
      check(`the same page shows no more than the level the provider rated that row at (${builtinRated.level})`, builtinRated.level === '3' && builtinRated.heading === 'Website level 3')
      check(`the Web3 Score page says why (${builtinRated.text.slice(0, 400).replaceAll('\n', ' | ')})`, builtinRated.text.includes('Capped at Level 3: loaded through IPFS Public gateways, which is rated Level 3.'))

      files.set(bucket, integrationFile(GATEWAYS_ID, 4))
      await reload()
      const own = await readUntil(app, '4', 'judged by')
      check(`the same page shows the Level 4 the provider judged once that row is rated Level 4 (${own.level})`, own.level === '4' && own.heading === 'Website level 4')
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

      files.set(ratedBucket, integrationFile(ratedId, 4, 'Rated mirror'))
      await chrome.waitForTimeout(FILES_KEPT_MS + 500)
      await navigateToFixture(app, 'https://rated.eth/', 'rated page')
      const ratedFour = await readUntil(app, '4', 'judged by')
      check(`a page an installed source loaded shows the Level 4 the provider judged once that source is rated Level 4, as a row Orivon ships does (${ratedFour.level})`, ratedFour.level === '4' && ratedFour.heading === 'Website level 4')
      check('and neither its label nor its page speaks of a cap', !ratedFour.label.includes('capped') && !ratedFour.text.includes('Capped at'))

      check(`the provider was asked for the integration bucket of the rated source (${asked.join(', ')})`, asked.includes(ratedBucket))
      check(`and for the integration bucket of the built-in row (${asked.join(', ')})`, asked.includes(bucket))
      check(`and for no connection bucket (${asked.join(', ')})`, !asked.some((url) => url.includes('/connection/')))
      expect([arrived.level, builtinUnrated.level, builtinRated.level, own.level, cappedRated.level, cappedUnrated.level, ratedFour.level]).toEqual(['3', '2', '3', '4', '3', '2', '4'])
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
