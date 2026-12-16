// The Helios package adds its own section to the bug report: the reads of logs its page answers, counted by chain and by how each ended, and nothing a page asked. A page reads logs of Ethereum and of
// Gnosis Chain over a range wider than the module takes (refused in words that ask for a smaller range, which needs no server), and the report made afterwards says so under
// `packages.helios.logReads`, with no address, topic or block of the reads in it; beside it the section states the shape of each chain's servers (`packages.helios.ethereumServers` and `packages.helios.gnosisServers`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-helios-log-reads-in-report.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { readReportPreview } from '../../../../test/support/report-preview.js'
import { HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openSite, runCode } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeStep } from '../../../../test/integrations/code-support.js'

const ADDRESS = '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d'
const TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const FROM = '0x2edec86'
const TO = '0x2ee4c86'
/** A range of 24576 blocks, which the module refuses with `limit` before any client is asked. */
const WIDE: CodeStep = { fn: 'getLogs', args: [{ fromBlock: FROM, toBlock: TO, address: [ADDRESS], topics: [TOPIC] }] }
/** The site holds the read group of each code, so its page asks for that group alone: asking for all of a code's groups opens the question of the others. */
const READ = { groups: ['read'] }
const OUTCOMES = ['answered', 'split', 'tooWide', 'tooSlow', 'tooLarge', 'failed'] as const

type Counts = Record<(typeof OUTCOMES)[number], number>
interface ServersStated { readonly choice: string, readonly own: number, readonly beacon: number, readonly tried: number, readonly failed: number, readonly last: string }
interface HeliosSection {
  readonly logReads: { readonly ethereum: Counts, readonly gnosis: Counts }
  readonly ethereumServers: ServersStated
  readonly gnosisServers: ServersStated
  readonly carry: string
}

let app: ElectronApplication
let chrome: Page
const sites: AppServer[] = []

beforeAll(async () => {
  // The Helios row starts off in a test launch unless asked for; the seam's empty map refuses every server name its sockets dial, so no
  // read leaves this machine: the wide ranges are refused before any client is asked.
  const launched = await launchShell({ args: [HERMETIC_RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_INTEGRATION_SERVERS: '{}' } })
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(sites.map(async (site) => { await site.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The report page, opened from the chrome when it is not open yet. */
async function reportPage (): Promise<Page> {
  const open = (): Page | undefined => app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  if (open() === undefined) {
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    expect(await waitFor(() => open() !== undefined), 'orivon://report did not open').toBe(true)
  }
  const page = open() as Page
  await page.waitForSelector('#report-what')
  return page
}

/** What the report would say now: the description changes so that the preview, which main rebuilds after each change, is the one asked for. */
async function reportNow (what: string): Promise<{ readonly text: string, readonly packages: Record<string, unknown> }> {
  const page = await reportPage()
  await page.fill('#report-what', what)
  let read: { text: string, report: { description?: string, diagnostics?: { packages?: Record<string, unknown> } } | undefined } = { text: '', report: undefined }
  expect(await waitFor(async () => { read = await readReportPreview<NonNullable<typeof read.report>>(page); return read.report?.description === what }, 20_000), read.text.slice(0, 300)).toBe(true)
  return { text: read.text, packages: read.report?.diagnostics?.packages ?? {} }
}

const heliosOf = (packages: Record<string, unknown>): HeliosSection => packages['helios'] as HeliosSection

it('[app:package-adds-its-own-section-to-the-bug-report] the Helios package counts the reads of logs its page answers, by chain and by how each ended, in a section of the report under its name, with nothing a page asked in it', async () => {
  const before = await reportNow('Before the reads of logs')
  expect(Object.keys(before.packages)).toEqual([...Object.keys(before.packages)].sort())
  expect(Object.keys(heliosOf(before.packages))).toEqual(['logReads', 'ethereumServers', 'gnosisServers', 'carry'])
  // What became of an earlier version's switch of the light clients is one closed word: a fresh profile holds no earlier "off", so none.
  expect(heliosOf(before.packages).carry).toBe('none')
  // The shape of each chain's servers is stated as closed words and counts: which kind of servers its client was started on (unknown until one starts), how many are the person's, the calls, the failures and the last failure's word.
  for (const chain of ['ethereumServers', 'gnosisServers'] as const) {
    const servers = heliosOf(before.packages)[chain]
    expect(Object.keys(servers), chain).toEqual(['choice', 'own', 'beacon', 'tried', 'failed', 'last'])
    expect(['unknown', 'orivon', 'custom'], chain).toContain(servers.choice)
    expect(['none', 'no-answer', 'unreachable', 'rate-limited', 'server-error', 'refused', 'not-rpc', 'rpc-error', 'other'], chain).toContain(servers.last)
    expect(servers.failed, chain).toBeLessThanOrEqual(servers.tried)
  }
  // No client has started in this launch (no server can be reached, and the wide ranges are refused before any client is asked), so each chain says its choice is not known and counts no attempt.
  for (const chain of ['ethereumServers', 'gnosisServers'] as const) expect(heliosOf(before.packages)[chain], chain).toEqual({ choice: 'unknown', own: 0, beacon: 0, tried: 0, failed: 0, last: 'none' })
  for (const chain of ['ethereum', 'gnosis'] as const) expect(Object.keys(heliosOf(before.packages).logReads[chain])).toEqual([...OUTCOMES])

  const { site, view } = await openSite(app, chrome, 'log-reads-in-report', [{ code: 'ETH_NET_0_1', groups: ['read'] }, { code: 'GNOSIS_NET_0_1', groups: ['read'] }])
  sites.push(site)
  // Each read is refused in the words that ask for a smaller range: the same for the page, as ever.
  const ethereum = await runCode(site, view, 'ETH_NET_0_1', [WIDE, WIDE], READ)
  expect(ethereum.steps).toEqual([{ ok: false, code: 'limit' }, { ok: false, code: 'limit' }])
  const gnosis = await runCode(site, view, 'GNOSIS_NET_0_1', [WIDE], READ)
  expect(gnosis.steps).toEqual([{ ok: false, code: 'limit' }])

  // The page told its package of each read before the read was answered, so the report made now has all three.
  const after = await reportNow('After the reads of logs')
  const delta = (chain: 'ethereum' | 'gnosis'): Counts => Object.fromEntries(OUTCOMES.map((outcome) => [outcome, heliosOf(after.packages).logReads[chain][outcome] - heliosOf(before.packages).logReads[chain][outcome]])) as Counts
  expect(delta('ethereum')).toEqual({ answered: 0, split: 0, tooWide: 2, tooSlow: 0, tooLarge: 0, failed: 0 })
  expect(delta('gnosis')).toEqual({ answered: 0, split: 0, tooWide: 1, tooSlow: 0, tooLarge: 0, failed: 0 })

  // Counts only: nothing a page asked is in the report.
  for (const asked of [ADDRESS, ADDRESS.slice(2), TOPIC, TOPIC.slice(2), FROM, TO]) expect(after.text, asked).not.toContain(asked)
  expect(Object.keys(after.packages).sort()).toEqual(Object.keys(after.packages))
}, QA_TEST_TIMEOUT_MS * 2)
