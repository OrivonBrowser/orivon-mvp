// A page shows no more trust than the source that loaded it. A `.eth` name whose content a Web3 Score provider judged Level 4, loaded by the gateways
// row the IPFS package ships, shows the level the provider rated that source at (Level 3 here), Level 2 for a source nobody rated, and Level 4 once its
// source is rated Level 4. The Web3 Score page says why, and the shield's label says the level is capped by its source. The page rests on the row and on the
// package's reader that fetched the files, one integration filed under the package's bundle, so the provider's `integration` bucket of that reader is rated,
// and left unrated, for both. The provider is a static server on loopback. It holds back the reader's bucket the first time, though the page's own bucket
// answers at once: a page read through a reader counts as checked only once the providers' word on that reader is in, so until it answers the shield paints
// no level and speaks of no cap, and then shows the level by itself.
// An installed source here is a TLS gateway on loopback (a test build lets an endpoint be on this computer, and Chromium is told to trust that gateway's key)
// that an integration brings as the server of an IPFS row. The package's reader reads that server, but a server another integration brought never counts as the
// check of what a name points to (provisional: whether it should is the owner's call, and a check through it would be capped by the reader's rating). So a page it
// loads is not checked, no provider is asked about it, and it shows Level 2 whatever the source is rated from Level 2 up; a source rated Level 1 still caps it at
// Level 1. That a page is capped at the rating of an installed source that does check is held by e2e-protocol-trust.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipfs-source-reports.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { loadingSource } from '../../../main/integrations/builtins/loading.js'
import { IPFS_DECLARATION_ID } from '../integration/declaration.js'
import { IPFS_PACKET } from '../listing.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { HERMETIC_RESOLVER, findChrome } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, navigateToFixture, runPhase } from '../../../../test/support/e2e-helpers.js'
import { installedRow, seedGrant, seedInstalled } from '../../../../test/support/integrations-page-support.js'
import { packetIntegrationId } from '../../../../test/support/preinstalled-packets.js'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { bucketFile, bucketOf, ensResolverId, listen, readScore } from '../../../../test/web3/score-provider-support.js'

const PROVIDER_NAME = 'Source e2e provider'
/** What the cap of a page the package's gateways row loaded names: the row, and the reader integration it read through. */
const PACKAGE_SOURCES = 'IPFS Public gateways and IPFS from ipfs.orivon.eth'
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
const integrationFile = (id: string, level: number, name = 'IPFS from ipfs.orivon.eth'): string => JSON.stringify({
  standard: 'orivon-web3-score/1', subject: 'integration', bucket: bucketOf(id), entries: [{ id, name, evaluated: '2026-11-12', trustlessity: { level } }]
})

it('caps the level of a page at its source, built in or installed: the level a provider rated it at, Level 2 for one nobody rated, and no cap for one rated Level 4', async () => {
  await runPhase('source-reports', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-source-reports-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const gateways = await startNamedGateway({ builtin: site('built-in page') })
    const rated = await startNamedGateway({ viaRated: site('rated page') }, { tls })
    const unrated = await startNamedGateway({ viaUnrated: site('unrated page') }, { tls })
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
    // The name resolver that answers every `.eth` name here, the row of the ENS package: a page opened from its record rests on it as on the source that fetched the files, so the provider rates it Level 4 and the sources alone set the levels this spec reads.
    const readerId = await packetIntegrationId(IPFS_PACKET, IPFS_DECLARATION_ID)
    const ensId = await ensResolverId()
    files.set(`/score/integration/${bucketOf(ensId)}.json`, integrationFile(ensId, 4, "Orivon's ENS resolver"))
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
          ...ipfsGatewayEnv(gateways),
          ORIVON_TEST_DOH: `${gateways.url}/dns-query`,
          ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1'
        }
      })

      const live = app
      const chrome = findChrome(live)
      const bucket = `/score/integration/${bucketOf(readerId)}.json`
      const reload = async (): Promise<void> => {
        await chrome.waitForTimeout(FILES_KEPT_MS + 500)
        await navigateToFixture(live, 'https://builtin.eth/', 'built-in page')
      }

      files.set(bucket, integrationFile(readerId, 3))
      heldBack.add(bucket)
      await navigateToFixture(app, 'https://builtin.eth/', 'built-in page')
      const shieldNow = async (): Promise<{ level: string | null, label: string }> => await chrome.evaluate(() => ({
        level: document.querySelector('#web3-score-btn .web3-shield')?.getAttribute('data-level') ?? null,
        label: document.querySelector('#web3-score-btn')?.getAttribute('aria-label') ?? ''
      }))
      const checking = await shieldNow()
      check(`while the provider has yet to say how well the reader is rated the shield paints no level (${String(checking.level)}, ${checking.label})`, checking.level === null)
      check('and it speaks of no cap yet', !checking.label.includes('capped'))
      const arrived = await readUntil(app, '3', 'Capped at Level 3')
      check(`the shield then shows the level the provider rated the row at, with no new load (${arrived.level}, ${arrived.label})`, arrived.level === '3' && arrived.text.includes(`Capped at Level 3: loaded through ${PACKAGE_SOURCES}, which are rated Level 3.`))

      heldBack.delete(bucket)
      files.delete(bucket)
      await reload()
      const builtinUnrated = await readUntil(app, '2', 'Capped at Level 2')
      check(`a page a built-in row loaded shows Level 2 while no provider rated that row (${builtinUnrated.level})`, builtinUnrated.level === '2' && builtinUnrated.heading === 'Website level 2')
      check(`and the page says the source is not rated (${builtinUnrated.text.slice(0, 400).replaceAll('\n', ' | ')})`, builtinUnrated.text.includes(`Capped at Level 2: loaded through ${PACKAGE_SOURCES}, which are not rated by any Web3 Score provider.`))
      check(`the shield's label says the level is capped by its source (${builtinUnrated.label})`, builtinUnrated.label.includes(`capped by its source (${PACKAGE_SOURCES})`))

      files.set(bucket, integrationFile(readerId, 3))
      await reload()
      const builtinRated = await readUntil(app, '3', 'Capped at Level 3')
      check(`the same page shows no more than the level the provider rated that row at (${builtinRated.level})`, builtinRated.level === '3' && builtinRated.heading === 'Website level 3')
      check(`the Web3 Score page says why (${builtinRated.text.slice(0, 400).replaceAll('\n', ' | ')})`, builtinRated.text.includes(`Capped at Level 3: loaded through ${PACKAGE_SOURCES}, which are rated Level 3.`))

      files.set(bucket, integrationFile(readerId, 4))
      await reload()
      const own = await readUntil(app, '4', 'judged by')
      check(`the same page shows the Level 4 the provider judged once that row is rated Level 4 (${own.level})`, own.level === '4' && own.heading === 'Website level 4')
      check('and neither its label nor its page speaks of a cap', !own.label.includes('capped') && !own.text.includes('Capped at'))

      const notChecked = (read: Score): boolean => read.level === '2' && read.mark === 'Web?' && read.text.includes('judges only a page whose files Orivon checked (Level 2)')
      await navigateToFixture(app, 'https://rated.eth/', 'rated page')
      const installedRated = await readUntil(app, '2', 'not checked')
      check(`a page an installed source loaded is not checked by it, so it shows Level 2 and no provider judges it, though the source is rated Level 3 (${installedRated.level}, ${installedRated.label})`, notChecked(installedRated))
      check(`and the page says it was loaded from that source and not checked (${installedRated.text.slice(0, 600).replaceAll('\n', ' | ')})`, installedRated.text.includes('Loaded from\nIPFS Rated mirror · not checked'))

      await navigateToFixture(app, 'https://unrated.eth/', 'unrated page')
      const installedUnrated = await readUntil(app, '2', 'not checked')
      check(`a page a source nobody rated loaded is not checked either, and shows Level 2 (${installedUnrated.level}, ${installedUnrated.label})`, notChecked(installedUnrated))
      check(`and the page says it was loaded from that source and not checked (${installedUnrated.text.slice(0, 600).replaceAll('\n', ' | ')})`, installedUnrated.text.includes('Loaded from\nIPFS Example mirror · not checked'))

      files.set(ratedBucket, integrationFile(ratedId, 1, 'Rated mirror'))
      await chrome.waitForTimeout(FILES_KEPT_MS + 500)
      await navigateToFixture(app, 'https://rated.eth/', 'rated page')
      const installedRatedOne = await readUntil(app, '1', 'Capped at Level 1')
      check(`a source rated Level 1 still caps the page it loaded, though no check of the page rests on it (${installedRatedOne.level})`, installedRatedOne.level === '1' && installedRatedOne.heading === 'Website level 1')
      check(`and the Web3 Score page says why (${installedRatedOne.text.slice(0, 400).replaceAll('\n', ' | ')})`, installedRatedOne.text.includes('Capped at Level 1: loaded through IPFS Rated mirror, which is rated Level 1.'))
      check(`and the shield's label says the level is capped by its source (${installedRatedOne.label})`, installedRatedOne.label.includes('capped by its source (IPFS Rated mirror)'))

      files.set(ratedBucket, integrationFile(ratedId, 4, 'Rated mirror'))
      await chrome.waitForTimeout(FILES_KEPT_MS + 500)
      await navigateToFixture(app, 'https://rated.eth/', 'rated page')
      const installedRatedFour = await readUntil(app, '2', 'not checked')
      check(`rating that source Level 4 lifts nothing: its page is still not checked and shows Level 2 (${installedRatedFour.level}, ${installedRatedFour.label})`, notChecked(installedRatedFour) && !installedRatedFour.label.includes('capped'))
      const installedPages = [`cid:${rated.roots['viaRated']!}`, `cid:${unrated.roots['viaUnrated']!}`].map((id) => `/score/website/${bucketOf(id)}.json`)

      check(`the provider was asked for the integration bucket of the rated source (${asked.join(', ')})`, asked.includes(ratedBucket))
      check(`and for the integration bucket of the built-in row (${asked.join(', ')})`, asked.includes(bucket))
      check(`and for no connection bucket (${asked.join(', ')})`, !asked.some((url) => url.includes('/connection/')))
      check(`and for no website bucket of a page an installed source loaded (${installedPages.join(', ')})`, !asked.some((url) => installedPages.includes(url)))
      expect([arrived.level, builtinUnrated.level, builtinRated.level, own.level, installedRated.level, installedUnrated.level, installedRatedOne.level, installedRatedFour.level]).toEqual(['3', '2', '3', '4', '2', '2', '1', '2'])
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
