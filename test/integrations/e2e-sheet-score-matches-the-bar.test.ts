// The score the wallet's signing sheet and the first-visit question name for a site is the one the address bar shows for the same
// page. A `.eth` name whose content the person's Web3 Score provider judged Level 4 by the content's CID, and nothing else, reads
// Level 4 on the bar and `L4 · <provider>` on the sheet, never the Level 2 this browser observed beside the provider's name; a site
// no provider judged is `Web?` on the bar and `Not rated` on the sheet. A page that is still loading through a source nobody rated
// is shown at Level 2 by the bar and by the first-visit question alike. The provider is a loopback server, the sites are published
// to the fixture gateway and reached by name, the Account holds the published BIP-39 test phrase, and a site's own script asks for
// a signature the moment it loads.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-sheet-score-matches-the-bar.test.ts
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import type { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { confirmGone, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, navigateToFixture, readShield, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { bucketFile, bucketOf, listen, shippedSourceFiles } from '../web3/score-provider-support.js'
import { grantCode } from './code-support.js'
import { registerBareSite } from './use-support.js'

const PROVIDER_NAME = 'Fixture provider'
const JUDGED = 'sheet-judged.eth'
const PLAIN = 'sheet-plain.eth'
const FIRST_VISIT = 'sheet-first-visit.eth'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 120_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A site that asks the Account for a signature as soon as its script runs, and notes how that ended on its body. */
const signingSite = (title: string): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}<script src="app.js"></script></body>`,
  'app.js': `(async () => {
  try {
    const handle = await window.orivon.use('ETH_0_1', { groups: ['addresses', 'sign'] })
    await handle.signMessage(new TextEncoder().encode('Log in to ${title}'))
    document.body.dataset.signed = 'yes'
  } catch (error) {
    document.body.dataset.signed = 'refused'
  }
})()`
})

/** A site that declares a capability, so its first visit asks. */
const askingSite = (title: string): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${title}</body>`,
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'app.orivon.sheet.firstvisit', name: title, version: '1.0.0', entry: 'index.html', capabilities: { fs: { quotaBytes: 1_048_576 } }, domain: FIRST_VISIT })
})

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>

/** A Web3 Score provider on loopback that judges `judged` (a CID, with the names its evaluation lists) at Level 4, and rates the integrations Orivon ships at Level 4 when `ratesSources`. */
async function startProvider (judged: ReadonlyArray<{ readonly root: string, readonly names: readonly string[] }>, ratesSources: boolean): Promise<{ server: Server, port: number }> {
  const byBucket = new Map<string, unknown[]>()
  for (const { root, names } of judged) {
    const id = `cid:${root}`
    byBucket.set(bucketOf(id), [...byBucket.get(bucketOf(id)) ?? [], { id, name: 'Fixture site', evaluated: '2026-10-05', trustlessity: { level: 4 }, names }])
  }
  const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })]])
  for (const [bucket, entries] of byBucket) files.set(`/score/website/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'website', bucket, entries }))
  if (ratesSources) for (const [path, body] of await shippedSourceFiles(4)) files.set(path, body)
  return await listen((req, res) => {
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
}

async function launch (gateway: Gateway, provider: { port: number }, names: Readonly<Record<string, string>>): Promise<ElectronApplication> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: {
      ORIVON_TEST_WALLET_MNEMONIC: PHRASE,
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify(Object.fromEntries(Object.entries(names).map(([name, site]) => [name, `ipfs://${gateway.roots[site]!}`]))),
      ...ipfsGatewayEnv(gateway)
    },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
    }
  })
  const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
  if (!listening) throw new Error('the verifier host never reported listening')
  await stubNativeDialogs(app)
  return app
}

/** Waits until the shield shows `level` and reads it with the mark beside it. */
async function shieldAt (app: ElectronApplication, level: string): Promise<{ level: string | null, mark: string }> {
  const chrome = findChrome(app)
  await waitFor(async () => await chrome.evaluate((want: string) => document.querySelector('#web3-score-btn .web3-shield')?.getAttribute('data-level') === want, level), 20_000)
  return await readShield(chrome)
}

/** Opens `name`, whose script asks for a signature, and reads the sheet that draws; the sheet is rejected so the page ends. */
async function signingSheetOf (app: ElectronApplication, name: string, title: string): Promise<{ asker: string, badge: string }> {
  const origin = `https://${name}`
  await registerBareSite(app, origin, `app.orivon.sheet.${title.toLowerCase().replace(/[^a-z]/g, '')}`)
  await grantCode(app, origin, 'ETH_0_1', ['addresses', 'sign'])
  await navigateToFixture(app, `${origin}/`, title)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  const badge = await sheet.locator('.cs-badge-text').textContent() ?? ''
  await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  return { asker: read.asker, badge }
}

it('names on a signing sheet the level the address bar shows for the same page, and Not rated for a site no provider judged', async () => {
  await runPhase('sheet-score-matches-the-bar', async (check) => {
    const gateway = await startNamedGateway({ judged: signingSite('Judged site'), plain: signingSite('Plain site') })
    const provider = await startProvider([{ root: gateway.roots['judged']!, names: [JUDGED] }], true)
    let app: ElectronApplication | undefined
    try {
      app = await launch(gateway, provider, { [JUDGED]: 'judged', [PLAIN]: 'plain' })

      const judged = await signingSheetOf(app, JUDGED, 'Judged site')
      const bar = await shieldAt(app, '4')
      check(`the bar shows the Level 4 the provider judged the content (${bar.level}/${bar.mark})`, bar.level === '4' && bar.mark === 'Web3')
      check(`the signing sheet names that same level and the provider that gave it (${judged.badge})`, judged.badge === `L4 · ${PROVIDER_NAME}`)
      check(`beside the name of the site that asks (${judged.asker})`, judged.asker.includes(JUDGED) && judged.asker.includes(`L4 · ${PROVIDER_NAME}`))

      const plain = await signingSheetOf(app, PLAIN, 'Plain site')
      const unrated = await shieldAt(app, '2')
      check(`the bar shows the Level 2 this browser observed, unscored (${unrated.level}/${unrated.mark})`, unrated.level === '2' && unrated.mark === 'Web?')
      check(`the signing sheet says Not rated, with no provider beside a level it did not give (${plain.badge})`, plain.badge === 'Not rated')
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('draws on the first-visit question the level the bar shows at that moment: Level 2 for a page loading through a source nobody rated', async () => {
  await runPhase('first-visit-score-matches-the-bar', async (check) => {
    const gateway = await startNamedGateway({ asking: askingSite('Asking site') })
    // The content is judged Level 4 and no integration that loads it is rated, so the page shows no more than the Level 2 an unrated source lends.
    const provider = await startProvider([{ root: gateway.roots['asking']!, names: [] }], false)
    let app: ElectronApplication | undefined
    try {
      app = await launch(gateway, provider, { [FIRST_VISIT]: 'asking' })
      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `https://${FIRST_VISIT}/`)
      const panel = await waitQuestion(app, 60_000)
      const asked = await readQuestion(panel)
      const bar = await shieldAt(app, '2')
      check(`the bar shows the Level 2 the unrated source lends (${bar.level}/${bar.mark})`, bar.level === '2' && bar.mark === 'Web2.5')
      check(`the question names that same level, and no provider beside it (${asked.badge})`, asked.badge === 'L2')
      await answerQuestion(app, 'Grant all')
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
