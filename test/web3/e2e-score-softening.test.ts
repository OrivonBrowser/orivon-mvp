// The softening of a high-risk request by a real Web3 Score provider (ADR-0156-four-risk-levels-and-softening-by-web3-score),
// through the shipped wiring: the provider chosen in Settings rates one loopback app Level 4 and another Level 3, each
// declaring an unlimited network request. The Level 4 app's question and site-info rows are drawn plain, the Level 3
// app keeps its warning, and with `consent.softenForLevel4` off the Level 4 app warns again. A Level 4 app the provider
// also warns of (a drainer) is not softened: its question leads with the provider's warning and keeps every row's warning.
//
// RUN THIS WITH: node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-score-softening.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Server } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { answerAndRead, stubNativeDialogs, type QuestionText } from '../support/question-support.js'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, readShield, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { bucketFile, bucketOf, listen } from './score-provider-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 120_000 + APP_CLOSE_RACE_MS * 2
const FOUR = 'sha256:' + '4d'.repeat(32)
const THREE = 'sha256:' + '5e'.repeat(32)
const WARNED = 'sha256:' + '6f'.repeat(32)

async function startApp (id: string, bundleHash: string): Promise<{ server: Server, url: string }> {
  const tree = JSON.stringify({ bundleHash, leaves: { '/index.html': 'sha256:' + 'c'.repeat(64) } })
  const manifest = JSON.stringify({ orivonApiVersion: 0, id, name: 'Score softening e2e fixture', version: '1.0.0', entry: 'index.html', capabilities: { net: { tcp: { connect: ['*:*'] } } } })
  const { server, port } = await listen((req, res) => {
    if (req.url === '/.well-known/orivon-ddoc.json') res.writeHead(200, { 'content-type': 'application/json' }).end(tree)
    else if (req.url === '/.well-known/orivon.json') res.writeHead(200, { 'content-type': 'application/json' }).end(manifest)
    else res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><meta charset="utf-8"><title>fixture</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>fixture</body>')
  })
  return { server, url: `http://127.0.0.1:${String(port)}/` }
}

async function startProvider (): Promise<{ server: Server, port: number }> {
  const files = new Map<string, string>([
    ['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: 'E2E provider', bucketHexChars: 2 })]
  ])
  for (const [id, level] of [[FOUR, 4], [THREE, 3]] as const) files.set(`/score/website/${bucketOf(id)}.json`, bucketFile(id, level))
  files.set(`/score/website/${bucketOf(WARNED)}.json`, bucketFile(WARNED, 4, undefined, { warnings: [{ kind: 'drainer' }] }))
  return await listen((req, res) => {
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
}

async function launchWith (address: string, soften: boolean): Promise<ElectronApplication> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_DEV_ORIGINS: '1' },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': address, 'consent.softenForLevel4': soften } }))
    }
  })
  await stubNativeDialogs(app)
  await waitFor(async () => await shellWindowCount(app) === 2)
  await waitForAddressBarStable(findChrome(app))
  return app
}

/** Opens the app at `url`, grants its question and returns what the question and the site-info rows showed. */
async function visit (app: ElectronApplication, url: string): Promise<{ question: QuestionText, level: string | null, warnedRows: number, rows: number }> {
  const chrome = findChrome(app)
  await clickAddressBarRetrying(chrome, url)
  const question = await answerAndRead(app, 'Grant all')
  await waitFor(async () => (await chrome.getAttribute('#site-permissions-btn', 'hidden')) === null, 15_000)
  await chrome.waitForTimeout(500)
  const shield = await readShield(chrome)
  await chrome.click('#site-permissions-btn')
  const popupOf = (): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))
  await waitFor(() => popupOf() !== undefined, 5_000)
  const popup = popupOf()
  if (popup === undefined) throw new Error('the site-info popup did not open')
  await waitFor(async () => (await popup.$$('.row')).length > 0, 5_000)
  const counts = await popup.evaluate(() => ({ warnedRows: document.querySelectorAll('.row.warning').length, rows: document.querySelectorAll('.row').length }))
  await chrome.click('#site-permissions-btn')
  await waitFor(() => popupOf() === undefined, 5_000)
  return { question, level: shield.level, ...counts }
}

it('a real provider\'s Level 4 softens a high-risk request, Level 3 does not, and the setting turns it off', async () => {
  await runPhase('score-softening', async (check) => {
    const provider = await startProvider()
    const four = await startApp('app.orivon.fixture.soften-four', FOUR)
    const three = await startApp('app.orivon.fixture.soften-three', THREE)
    const address = `http://127.0.0.1:${String(provider.port)}/score`
    let app: ElectronApplication | undefined
    try {
      app = await launchWith(address, true)
      const softened = await visit(app, four.url)
      check(`the Level 4 app's shield reads Level 4 (${String(softened.level)})`, softened.level === '4')
      check(`its question is drawn plain (${JSON.stringify(softened.question)})`, !softened.question.warning && !softened.question.choices.join('\n').includes('⚠'))
      check(`its site-info rows carry no warning (${softened.warnedRows}/${softened.rows})`, softened.rows > 0 && softened.warnedRows === 0)
      await closeElectronApp(app)
      app = undefined

      app = await launchWith(address, true)
      const kept = await visit(app, three.url)
      check(`the Level 3 app's shield reads Level 3 (${String(kept.level)})`, kept.level === '3')
      check(`its question keeps the warning (${JSON.stringify(kept.question)})`, kept.question.warning)
      check(`its site-info rows keep the warning (${kept.warnedRows}/${kept.rows})`, kept.rows > 0 && kept.warnedRows === kept.rows)
      await closeElectronApp(app)
      app = undefined

      app = await launchWith(address, false)
      const off = await visit(app, four.url)
      check(`with the setting off the Level 4 app's question warns again (${JSON.stringify(off.question)})`, off.question.warning)
      check(`and its site-info rows warn (${off.warnedRows}/${off.rows})`, off.rows > 0 && off.warnedRows === off.rows)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      for (const { server } of [provider, four, three]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  })
}, TEST_TIMEOUT_MS)

it('a Level 4 the provider also warns of is not softened: the question leads with the warning and every row keeps its own', async () => {
  await runPhase('score-softening-warned', async (check) => {
    const provider = await startProvider()
    const warned = await startApp('app.orivon.fixture.soften-warned', WARNED)
    const address = `http://127.0.0.1:${String(provider.port)}/score`
    let app: ElectronApplication | undefined
    try {
      app = await launchWith(address, true)
      const seen = await visit(app, warned.url)
      check(`the shield still reads Level 4 (${String(seen.level)})`, seen.level === '4')
      check(`its question keeps the warning (${JSON.stringify(seen.question)})`, seen.question.warning)
      check(`its first fact is the provider's warning, named (${JSON.stringify(seen.question.facts)})`, seen.question.facts[0] === 'Warning from E2E provider: wallet drainer')
      check(`no fact says a row was shown as Medium (${JSON.stringify(seen.question.facts)})`, !seen.question.facts.some((fact) => /medium|softened|lower/i.test(fact)))
      check(`its site-info rows all keep the warning (${seen.warnedRows}/${seen.rows})`, seen.rows > 0 && seen.warnedRows === seen.rows)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      for (const { server } of [provider, warned]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  })
}, TEST_TIMEOUT_MS)
