// A dApp that is connected to the wallet loads again when it is reloaded, on the real sites it matters for: live and opt-in
// (ORIVON_LIVE_DAPP=1; CI never sets it), because it needs the network and the sites' own scripts. Each site gets a fresh profile whose built-in Account holds a
// phrase made for the run, so the key has never held anything, and the run only connects: nothing is signed and nothing is sent.
//
// For each site it records, per phase, the requests the page makes of `window.ethereum` with when and how they ended, the events its listeners hear, what the
// page logs and throws, and whether the document drew: the site loaded and reloaded with no wallet connected, the connect, and two reloads while connected. The record
// is written to ORIVON_LIVE_DAPP_OUT (qa-artifacts/latest/dapp-reload-live by default), with a screenshot of each state.
// ORIVON_LIVE_DAPP_SITES=ens limits the run to the sites named.
//
//   node scripts/build/build-e2e.mjs && ORIVON_LIVE_DAPP=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-ethereum-reload-live.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateMnemonic, english } from 'viem/accounts'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, describe, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { answerAndRead, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { delay, findChrome, tabViews, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { pressables, PROBE_SCRIPT, Recorder, requestTable } from './ethereum-reload-support.js'

const LIVE = process.env['ORIVON_LIVE_DAPP'] === '1'
const OUT = process.env['ORIVON_LIVE_DAPP_OUT'] ?? join(process.cwd(), 'qa-artifacts', 'latest', 'dapp-reload-live')
const SITES = [
  { name: 'ens', url: 'https://app.ens.domains/' },
  { name: 'callthis', url: 'https://callthis.link/' }
].filter((site) => (process.env['ORIVON_LIVE_DAPP_SITES'] ?? 'ens,callthis').split(',').includes(site.name))
/** How long after a reload the document is read: a page that draws does so within the first of these, a page that is blank is still blank at the last. */
const SAMPLES_MS = [1_000, 3_000, 6_000, 10_000, 20_000, 40_000, 60_000]
const SITE_TEST_MS = 1_200_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

describe.skipIf(!LIVE)('a connected dApp reloaded, live', () => {
  for (const site of SITES) {
    it(`${site.name}: loads, connects and reloads`, async () => {
      const record = new Recorder(join(OUT, site.name))
      const app = await launchElectron({ appPath: '.', env: { ORIVON_TEST_WALLET_MNEMONIC: generateMnemonic(english), ORIVON_ETH_LIGHT_CLIENT: 'on' } })
      try {
        expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
        await stubNativeDialogs(app)
        await run(app, site, record)
      } finally {
        record.save()
        writeFileSync(join(OUT, `${site.name}-summary.txt`), summary(record))
        console.log(summary(record))
        await closeElectron(app).catch(() => {})
      }
    }, SITE_TEST_MS)
  }
})

const watched = new WeakSet<Page>()

async function run (app: ElectronApplication, site: { name: string, url: string }, record: Recorder): Promise<void> {
  const chrome = findChrome(app)
  const origin = new URL(site.url).origin
  let consumed = 0
  /** The tab's page, adopted the first time it is seen: listeners now, and the probe for every load from the next. */
  const viewOf = async (): Promise<Page> => {
    expect(await waitFor(() => tabViews(app, chrome).some((page: Page) => page.url().startsWith(origin)), 120_000)).toBe(true)
    const view = tabViews(app, chrome).find((page: Page) => page.url().startsWith(origin)) as Page
    if (!watched.has(view)) {
      watched.add(view)
      record.watch(view)
      await view.addInitScript(PROBE_SCRIPT)
      record.note('adopted', { url: view.url() })
    }
    return view
  }
  const mainSaid = (): void => {
    const all = mainOutput(app)
    const fresh = all.slice(consumed)
    consumed = all.length
    const lines = fresh.split('\n').filter((line) => /wallet|\[use\]|verifier|ethereum|compat|error|warn/i.test(line) && !/dbind|AT-SPI/.test(line))
    if (lines.length > 0) record.note('main', { text: lines.join('\n').slice(0, 4_000) })
  }
  const sample = async (view: Page, name: string, times: readonly number[] = SAMPLES_MS): Promise<void> => {
    const started = Date.now()
    for (const at of times) {
      const wait = at - (Date.now() - started)
      if (wait > 0) await delay(wait)
      const state = await record.dom(view)
      if (at === times[0] || at === times.at(-1)) await record.shot(view, `${name}-${String(at / 1000)}s`)
      if (state.hung === true) break
    }
    mainSaid()
  }
  const reload = async (name: string): Promise<Page> => {
    record.phase = name
    await chrome.click('#reload')
    await delay(500)
    const view = await viewOf()
    await sample(view, name)
    return view
  }

  record.phase = 'load'
  await clickAddressBarRetrying(chrome, site.url)
  let view = await viewOf()
  await delay(8_000)
  await record.dom(view)
  await record.shot(view, 'load')
  record.note('pressables', { names: await pressables(view) })
  mainSaid()

  view = await reload('reload-unconnected')

  record.phase = 'connect'
  try {
    await connect(app, view, record)
  } catch (error) {
    record.note('connect-failed', { error: String(error).slice(0, 600) })
  }
  await delay(5_000)
  view = await viewOf()
  await sample(view, 'connected', [2_000, 8_000])

  view = await reload('reload-connected-1')
  view = await reload('reload-connected-2')
}

/** The route a person takes: the site's own connect button, the wallet named Orivon in the list it opens when it opens one, then the question Orivon asks. */
async function connect (app: ElectronApplication, view: Page, record: Recorder): Promise<void> {
  const button = view.getByRole('button', { name: /connect/i }).or(view.getByRole('link', { name: /connect/i })).first()
  await button.click({ timeout: 30_000 })
  await delay(2_500)
  record.note('pressables', { names: await pressables(view), after: 'connect button' })
  await record.shot(view, 'connect-list')
  // A site that lists the wallets it found (EIP-6963) is asked for Orivon by name; one that talks to `window.ethereum` directly goes straight to the question.
  const choice = view.getByText(/^\s*orivon\s*$/i).first()
  if (await choice.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true, () => false)) await choice.click({ timeout: 30_000 })
  const said = await answerAndRead(app, 'Allow on this site')
  record.note('question', { said })
}

function summary (record: Recorder): string {
  const phases = [...new Set(record.entries.map((entry) => entry.phase))]
  const lines: string[] = []
  for (const phase of phases) {
    lines.push(`=== ${phase}`)
    for (const entry of record.entries) {
      if (entry.phase !== phase) continue
      const { at, kind, phase: _phase, ...rest } = entry
      if (kind === 'provider') continue
      lines.push(`${String(at).padStart(7)} ms  ${kind} ${JSON.stringify(rest).slice(0, 700)}`)
    }
    lines.push('--- provider', ...requestTable(record.entries, phase))
  }
  return lines.join('\n')
}
