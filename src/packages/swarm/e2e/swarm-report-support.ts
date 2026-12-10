// What the specs of the Swarm package read of what the node's page counted: the package's section of the bug report (`diagnostics.packages.<the package>`), as the report page shows it. The counts reach the browser
// within a couple of seconds of what made them, so a read asks again until the count a spec expects is there, or, with none expected, until two reads agree. The section leaves out an outcome that never happened;
// this puts the zero back, so a spec asserts a count as before, and keeps the text the report held, which a spec reads for what must not be in it.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { runCommand } from '../../../../test/support/auth-support.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { SWARM_PACKET } from '../listing.js'
import { CHECK_OUTCOMES } from '../publisher/own-node/words.js'
import { FEED_OUTCOMES, READ_BACKS, UPLOAD_OUTCOMES } from '../publisher/stats.js'

type Counts = Record<string, number>

/** The node the person named, as the section states it. */
export interface OwnNodeSection {
  readonly chosen: string
  readonly lastCheck: string
  readonly checks: Counts
  /** The uploads that went through the node the person named. */
  readonly uploads: Counts
  readonly readBacks: Counts
}

export interface SwarmCountsReading {
  /** The section as the report held it, whole: what a spec reads to see that no address, token or reference is in it. */
  readonly sectionText: string
  readonly ownNode: OwnNodeSection
  readonly feedCreates: Counts
  readonly feedUpdates: Counts
}

const zero = (words: readonly string[]): Counts => Object.fromEntries(words.map((word) => [word, 0]))
const filled = (words: readonly string[], told: unknown): Counts => ({ ...zero(words), ...(typeof told === 'object' && told !== null ? told as Counts : {}) })

/** The whole text of the report as the page shows it before anything is sent; the tab it opened in is closed again. */
async function readReportText (app: ElectronApplication, chrome: Page): Promise<string> {
  const open = (): Page[] => app.windows().filter((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  await runCommand(chrome, 'report.open')
  expect(await waitFor(() => open().length > 0)).toBe(true)
  const page = open()[0] as Page
  const tab = (await activeTabInfo(chrome)).activeId as string
  await page.waitForSelector('#report-preview', { state: 'attached' })
  let text = ''
  expect(await waitFor(async () => { text = await page.locator('#report-preview').textContent() ?? ''; return text.includes('"packages"') }), text.slice(0, 300)).toBe(true)
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, tab)
  expect(await waitFor(() => open().length === 0)).toBe(true)
  return text
}

const POLL_MS = 500
const POLL_WITHIN_MS = 20_000

type Expected = { readonly [key: string]: unknown }

/** One read of the section, from a report opened and closed again. */
async function readSection (app: ElectronApplication, chrome: Page): Promise<SwarmCountsReading> {
  const text = await readReportText(app, chrome)
  const section = (JSON.parse(text) as { diagnostics: { packages?: Record<string, Record<string, unknown> | undefined> } }).diagnostics.packages?.[SWARM_PACKET.name]
  expect(section, 'the package states its section of the report').toBeDefined()
  const told = section as Record<string, unknown>
  return {
    sectionText: JSON.stringify(told),
    ownNode: {
      chosen: typeof told['chosen'] === 'string' ? told['chosen'] : 'builtin',
      lastCheck: typeof told['lastCheck'] === 'string' ? told['lastCheck'] : 'never',
      checks: filled(CHECK_OUTCOMES, told['checks']),
      uploads: filled(UPLOAD_OUTCOMES, told['ownUploads']),
      readBacks: filled(READ_BACKS, told['readBacks'])
    },
    feedCreates: filled(FEED_OUTCOMES, told['feedCreates']),
    feedUpdates: filled(FEED_OUTCOMES, told['feedUpdates'])
  }
}

const holds = (reading: SwarmCountsReading, expected: Expected): boolean => {
  try {
    expect(reading).toMatchObject(expected)
    return true
  } catch {
    return false
  }
}

/** What the page counted of the node the person named and of its feeds, from the report: read again until it holds what `expected` says, or until two reads agree when none is given. The last read comes back when time runs out, so the spec's own assertion shows what was there. */
export async function swarmCounts (app: ElectronApplication, chrome: Page, expected?: Expected): Promise<SwarmCountsReading> {
  const until = Date.now() + POLL_WITHIN_MS
  let last = await readSection(app, chrome)
  for (;;) {
    if (expected !== undefined && holds(last, expected)) return last
    if (Date.now() >= until) return last
    await new Promise<void>((resolve) => { setTimeout(resolve, POLL_MS) })
    const next = await readSection(app, chrome)
    if (expected === undefined && next.sectionText === last.sectionText) return next
    last = next
  }
}
