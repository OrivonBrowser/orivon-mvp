// A judged level counts only at the names the provider's evaluation lists and at the content's own address. Two
// `.eth` names point at one site and the evaluation lists one of them: the shield and the Web3 Score page show the
// judged level at the listed name, and at the other the level this browser observed, with a note naming the listed
// name. The files' own `ipfs://` address and a local origin in developer mode count too, and an evaluation that
// lists no names still counts at a name with no manifest to bind it, while one that lists only names this client
// cannot read counts at no name. Driven through the test seam's gateway, so
// nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-score-names.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Server } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { bucketOf, listen, readScore, shippedSourceFiles, startSite } from './score-provider-support.js'

const PROVIDER_NAME = 'Names e2e provider'
const LISTED = 'listed.eth'
const COPY = 'copy.eth'
const LEGACY = 'legacy.eth'
const UNREADABLE = 'unreadable.eth'
const DEV_HASH = 'sha256:' + '3c'.repeat(32)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 5 + DEFAULT_ACTION_TIMEOUT_MS * 14 + APP_CLOSE_RACE_MS + 120_000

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

it('[app:score-counts-only-at-listed-names] the shield and the Web3 Score page count a judged level at a listed name, the files\' own address and a developer-mode origin, and not at an unlisted name', async () => {
  await runPhase('score-names', async (check) => {
    const gateway = await startNamedGateway({ named: site('named fixture'), legacy: site('legacy fixture'), unreadable: site('unreadable fixture') })
    const entries = [
      { id: `cid:${gateway.roots['named']!}`, level: 4, names: [LISTED] },
      { id: `cid:${gateway.roots['legacy']!}`, level: 4, names: undefined },
      { id: `cid:${gateway.roots['unreadable']!}`, level: 4, names: ['ar://a-name-form-this-client-does-not-know'] },
      { id: DEV_HASH, level: 3, names: ['elsewhere.eth'] }
    ]
    const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })]])
    for (const { id } of entries) {
      const bucket = bucketOf(id)
      files.set(`/score/website/${bucket}.json`, JSON.stringify({
        standard: 'orivon-web3-score/1',
        subject: 'website',
        bucket,
        entries: entries.filter((entry) => bucketOf(entry.id) === bucket).map((entry) => ({ id: entry.id, name: 'Fixture site', evaluated: '2026-10-05', trustlessity: { level: entry.level }, ...(entry.names === undefined ? {} : { names: entry.names }) }))
      }))
    }
    for (const [path, body] of await shippedSourceFiles(4)) files.set(path, body)
    const provider = await listen((req, res) => {
      const body = files.get(req.url ?? '')
      if (body === undefined) res.writeHead(404).end()
      else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
    })
    const local = await startSite('dev fixture', DEV_HASH)
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: {
          ORIVON_DEV_ORIGINS: '1',
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [LISTED]: `ipfs://${gateway.roots['named']!}`, [COPY]: `ipfs://${gateway.roots['named']!}`, [LEGACY]: `ipfs://${gateway.roots['legacy']!}`, [UNREADABLE]: `ipfs://${gateway.roots['unreadable']!}` }),
          ...ipfsGatewayEnv(gateway)
        },
        seedProfile: async (dir: string) => {
          await mkdir(dir, { recursive: true })
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
        }
      })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')

      await navigateToFixture(app, `https://${LISTED}/`, 'named fixture')
      const listed = await readUntil(app, '4', 'judged by')
      check(`the shield paints the Level 4 the provider judges at the listed name (${listed.level}/${listed.mark})`, listed.level === '4' && listed.mark === 'Web3')
      check(`its Web3 Score page leads with Website level 4 and names the provider (${listed.heading})`, listed.heading === 'Website level 4' && listed.text.includes(`judged by ${PROVIDER_NAME}`))

      await navigateToFixture(app, `https://${COPY}/`, 'named fixture')
      const note = `${PROVIDER_NAME} judged these files for ${LISTED}, not for this address`
      const copy = await readUntil(app, '2', note)
      check(`at another name for the same files the shield keeps the observed Level 2 (${copy.level}/${copy.mark})`, copy.level === '2')
      check(`its Web3 Score page says the judgement was for ${LISTED} and is not counted here`, copy.heading === 'Website level 2' && copy.text.includes(note) && copy.text.includes('not counted here'))

      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `ipfs://${gateway.roots['named']!}`)
      check('the files\' own ipfs:// address opens', (await waitForTab(chrome, { address: `ipfs://${gateway.roots['named']!}/`, title: 'named fixture' })).ok)
      const own = await readUntil(app, '4', 'judged by')
      check(`the files' own ipfs:// address counts the judged level though no name lists it (${own.level})`, own.level === '4' && own.heading === 'Website level 4')

      await navigateToFixture(app, `https://${LEGACY}/`, 'legacy fixture')
      const legacy = await readUntil(app, '4', 'judged by')
      check(`an evaluation that lists no names still counts at a name whose content has no manifest (${legacy.level})`, legacy.level === '4')

      await navigateToFixture(app, `https://${UNREADABLE}/`, 'unreadable fixture')
      const cannotRead = `${PROVIDER_NAME} judged these files for names this version of Orivon cannot read`
      const unreadable = await readUntil(app, '2', cannotRead)
      check(`an evaluation that lists only names this client cannot read counts at no name, though the content has no manifest (${unreadable.level})`, unreadable.level === '2' && unreadable.heading === 'Website level 2' && unreadable.text.includes(cannotRead))

      await navigateToFixture(app, `http://127.0.0.1:${String(local.port)}/`, 'dev fixture')
      const dev = await readUntil(app, '3', 'Counted here because this local site runs in developer mode.')
      check(`a local origin in developer mode counts a level whose names list none of it (${dev.level})`, dev.level === '3' && dev.text.includes('Counted here because this local site runs in developer mode.'))

      expect([listed.level, copy.level, own.level, legacy.level, unreadable.level, dev.level]).toEqual(['4', '2', '4', '4', '2', '3'])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await new Promise<void>((resolve) => { local.server.close(() => { resolve() }) })
      await new Promise<void>((resolve) => { (provider.server as Server).close(() => { resolve() }); provider.server.closeAllConnections() })
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
