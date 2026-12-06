// The first-visit question of a published Web3site that declares the standard codes it expects to use
// (`Manifest.standards`): one switch row per group of each code, after the capability rows, every switch off, each row with
// the chip, the code and who would answer it that the code prompt draws. Grant all grants every row and Close the rows
// switched on, the code groups remembered; a group left off is not refused, so the site's own `orivon.use` still asks for
// it. Driven through the test seam's gateway, as test/web3/e2e-first-visit-switches.test.ts is.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-first-visit-codes.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, launchElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, switchRow, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { pageAt, pageValue, savedGrants, watchPages, withDeclaredTree } from '../web3/first-visit-support.js'
import { leaveBitcoinUnprovided, readRows } from './use-support.js'

const STANDARDS = ['BTC_NET_0_1', 'WEB3_SCORE_0_1']

/** The app's own script: it marks the page, and calls `orivon.use` for the codes a message names. The call is made from here because a page reaches `orivon` only from a script it loaded itself. */
const APP_SCRIPT = `document.body.dataset.app = 'ran'
window.addEventListener('message', (event) => {
  const codes = event.data && event.data.useCodes
  if (!Array.isArray(codes)) return
  orivon.use(codes).then(
    (handles) => { window.__use = { handles: handles.map((h) => h === null ? null : { code: h.code, functions: Object.keys(h).filter((n) => n !== 'code') }) } },
    (e) => { window.__use = { error: e.code || String(e), message: String(e.message) } }
  )
})`

const files = (name: string, id: string, capabilities: Record<string, unknown>, standards: string[]): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${name}<script src="app.js"></script></body>`,
  'app.js': APP_SCRIPT,
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id, name, version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities, standards })
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 14 + APP_CLOSE_RACE_MS + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The code grants saved for `origin`: `<code>/<group>` of each, with whether it was asked at install. */
function savedCodeGrants (userData: string, origin: string): Array<{ row: string, askedAtInstall: boolean }> {
  const file = join(userData, 'grants', originHash(origin), 'codes.json')
  if (!existsSync(file)) return []
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { grants?: Array<{ code: string, group: string, askedAtInstall?: boolean }> }
  return (parsed.grants ?? []).map((grant) => ({ row: `${grant.code}/${grant.group}`, askedAtInstall: grant.askedAtInstall === true })).sort((a, b) => a.row.localeCompare(b.row))
}

type Running = Awaited<ReturnType<typeof launchElectron>>

/**
 * The page's own `orivon.use(codes)`, started now once the tab has reloaded as the app; read what it came to with `useOutcome`.
 * The page of a first visit runs as an ordinary website while the question is open, with `orivon` already on it, and the answer
 * replaces it by the app's own document, so a call started before that ends with the page and no question comes for it: the
 * Node globals only the app's document has are what say it is the one.
 * `pageValue` answers null when a page is momentarily not there or slow to answer, so the start is retried; a nonce on the
 * page makes a retry that finds the message already posted a no-op, so the call is never made twice on one page.
 */
async function startUse (app: Running, url: string, codes: readonly string[]): Promise<void> {
  const isApp = await waitFor(async () => {
    const facts = await pageAt(app, url)
    return facts?.ran === 'ran' && facts.hasProcess && await pageValue(app, url, 'typeof window.orivon === "object"') === true
  }, 30_000)
  expect(isApp).toBe(true)
  const nonce = JSON.stringify(`${String(Date.now())}-${String(Math.random())}`)
  const post = `window.__useStarted === ${nonce} ? 1 : (window.__useStarted = ${nonce}, window.__use = undefined, window.postMessage({ useCodes: ${JSON.stringify(codes)} }, '*'), 1)`
  expect(await waitFor(async () => await pageValue(app, url, post) === 1, 30_000)).toBe(true)
}

/** What the started call came to, or undefined while it is still waiting for the person. */
async function useOutcome (app: Running, url: string): Promise<{ handles?: Array<{ code: string, functions: string[] } | null>, error?: string, message?: string } | undefined> {
  let outcome: unknown
  await waitFor(async () => { outcome = await pageValue(app, url, 'JSON.stringify(window.__use ?? null)'); return typeof outcome === 'string' && outcome !== 'null' }, 15_000)
  return typeof outcome === 'string' && outcome !== 'null' ? JSON.parse(outcome) as never : undefined
}

it('[app:first-visit-declared-codes] asks for the groups of the codes a site declares in the first-visit question, grants the rows Grant all or Close allows as remembered, and leaves a group switched off askable by the site', async () => {
  await runPhase('first-visit-declared-codes', async (check) => {
    const gateway = await startNamedGateway({
      all: await withDeclaredTree(files('All app', 'first.visit.codes.all', { fs: { quotaBytes: 1_048_576 } }, STANDARDS)),
      partial: await withDeclaredTree(files('Partial app', 'first.visit.codes.partial', { fs: { quotaBytes: 1_048_576 } }, STANDARDS)),
      only: await withDeclaredTree(files('Codes app', 'first.visit.codes.only', {}, STANDARDS))
    })
    let app: Running | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway), ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      const running = app
      await stubNativeDialogs(running)
      await leaveBitcoinUnprovided(running)
      await watchPages(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      const userData = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      // 1. Close with some rows on: the capability and the score group switched on are granted, the other code is left alone.
      const partialRoot = gateway.roots['partial']!
      const partialOrigin = `https://${partialRoot}.ipfs.orivon`
      await clickAddressBarRetrying(chrome, `ipfs://${partialRoot}`)
      const panel = await waitQuestion(running, 60_000)
      await panel.waitForSelector('.q:not(.arming)')
      const rows = await readRows(panel)
      check(`one capability row, then a row for each group of each declared code, in the order declared (${JSON.stringify(rows.map((row) => [row.id, row.tag]))})`, rows.length >= 3 && rows[0]?.id === 'fs' && rows.slice(1).every((row, index) => row.id === `use${String(index)}`) && rows[1]?.tag === 'BTC_NET_0_1' && rows.at(-1)?.tag === 'WEB3_SCORE_0_1')
      check('every switch starts off', rows.every((row) => !row.on))
      check('each code row says what it learns and who would answer it', rows.slice(1).every((row) => row.detail.includes('\nWhat it learns: ') || row.detail.includes('What it learns: ')) && (rows.at(-1)?.detail ?? '').includes('Answered by'))
      check('each code row wears a risk chip', rows.slice(1).every((row) => /^(Low|Medium|High|Severe)$/.test(row.risk)))
      const lastId = rows.at(-1)?.id ?? ''
      const btcRows = rows.filter((row) => row.tag === 'BTC_NET_0_1').length
      await switchRow(panel, 'fs')
      await switchRow(panel, lastId)
      check('switching rows grants nothing by itself', savedGrants(userData, partialOrigin).length === 0 && savedCodeGrants(userData, partialOrigin).length === 0)
      await answerQuestion(running, 'Close')
      const entered = await waitForTab(chrome, { address: `ipfs://${partialRoot}/`, title: 'Partial app' }, 60_000)
      check(`the app opened (${JSON.stringify(entered.info)})`, entered.ok)
      check(`the capability switched on is granted (${JSON.stringify(savedGrants(userData, partialOrigin))})`, await waitFor(() => JSON.stringify(savedGrants(userData, partialOrigin)) === '["fs"]', 20_000))
      // The code grants are saved after the capability ones, so a read the moment the capability shows is read too early.
      const savedAny = await waitFor(() => savedCodeGrants(userData, partialOrigin).length > 0, 20_000)
      const kept = savedCodeGrants(userData, partialOrigin)
      check(`only the score group is granted, remembered and marked as asked at install (${JSON.stringify(kept)})`, savedAny && kept.length === 1 && kept[0]?.row.startsWith('WEB3_SCORE_0_1/') === true && kept[0].askedAtInstall)
      const url = `${partialOrigin}/`
      await startUse(running, url, ['WEB3_SCORE_0_1'])
      const granted = await useOutcome(running, url)
      check(`the granted code is answered with no question (${JSON.stringify(granted)})`, granted?.handles?.[0]?.code === 'WEB3_SCORE_0_1' && await questionGone(running))
      await startUse(running, url, ['BTC_NET_0_1'])
      const asked = await waitQuestion(running, 20_000).catch(async (error: unknown) => { throw new Error(`no question came for the code left off; the page's call is at ${JSON.stringify(await pageValue(running, url, 'JSON.stringify({ use: window.__use ?? null, process: typeof process })'))}`, { cause: error }) })
      await asked.waitForSelector('.q:not(.arming)')
      const askedRows = await readRows(asked)
      check(`the code left off is still asked about by the site, and only its groups (${JSON.stringify(askedRows.map((row) => row.tag))})`, askedRows.length === btcRows && askedRows.every((row) => row.tag === 'BTC_NET_0_1'))
      await answerQuestion(running, 'Not now')
      check('Not now is a denial for the call, as for any site', (await useOutcome(running, url))?.error === 'denied')

      // 2. Grant all: every row, the code groups remembered.
      const allRoot = gateway.roots['all']!
      const allOrigin = `https://${allRoot}.ipfs.orivon`
      await clickAddressBarRetrying(chrome, `ipfs://${allRoot}`)
      const second = await waitQuestion(running, 60_000)
      await second.waitForSelector('.q:not(.arming)')
      check('the second site is asked the same rows', (await readRows(second)).length === rows.length)
      await answerQuestion(running, 'Grant all')
      const allEntered = await waitForTab(chrome, { address: `ipfs://${allRoot}/`, title: 'All app' }, 60_000)
      check(`Grant all lets the app in (${JSON.stringify(allEntered.info)})`, allEntered.ok)
      const savedAll = await waitFor(() => savedCodeGrants(userData, allOrigin).length === rows.length - 1, 20_000)
      const everything = savedCodeGrants(userData, allOrigin)
      check(`every group of both codes is granted and remembered (${JSON.stringify(everything)})`, savedAll && everything.every((grant) => grant.askedAtInstall))
      const allUrl = `${allOrigin}/`
      await startUse(running, allUrl, STANDARDS)
      const all = await useOutcome(running, allUrl)
      check(`asking again draws no question, and the code the browser provides has its handle (${JSON.stringify(all)})`, all?.handles?.[1]?.code === 'WEB3_SCORE_0_1' && await questionGone(running))

      // 3. A manifest that declares codes and no capability is still asked, and Close with nothing on lets the app in with nothing granted.
      const onlyRoot = gateway.roots['only']!
      const onlyOrigin = `https://${onlyRoot}.ipfs.orivon`
      await clickAddressBarRetrying(chrome, `ipfs://${onlyRoot}`)
      const codesOnly = await waitQuestion(running, 60_000)
      await codesOnly.waitForSelector('.q:not(.arming)')
      const onlyRows = await readRows(codesOnly)
      check(`a question with code rows alone (${JSON.stringify(onlyRows.map((row) => row.id))})`, onlyRows.length === rows.length - 1 && onlyRows.every((row) => row.id.startsWith('use')))
      await answerQuestion(running, 'Close')
      const plain = await waitForTab(chrome, { address: `ipfs://${onlyRoot}/`, title: 'Codes app' }, 60_000)
      check(`closed with every switch off, the app is let in (${JSON.stringify(plain.info)})`, plain.ok)
      await delay(ABSENCE_SETTLE_MS)
      check('nothing is granted and nothing refused, so no question returns', savedCodeGrants(userData, onlyOrigin).length === 0 && savedGrants(userData, onlyOrigin).length === 0 && await questionGone(running))

      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
