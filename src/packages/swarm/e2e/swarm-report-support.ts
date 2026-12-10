// What the specs of the Swarm package read of what the node's page counted: the package's section of the bug report (`diagnostics.packages.<the package>`), as the report page shows it. The counts reach the browser
// within a couple of seconds of what made them, so a read waits that long first. The section leaves out an outcome that never happened; this puts the zero back, so a spec asserts a count as before.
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

/** What the page counted of the node the person named and of its feeds, from the report. */
export async function swarmCounts (app: ElectronApplication, chrome: Page, settleMs = 3_000): Promise<SwarmCountsReading> {
  await new Promise<void>((resolve) => { setTimeout(resolve, settleMs) })
  const text = await readReportText(app, chrome)
  const section = (JSON.parse(text) as { diagnostics: { packages?: Record<string, Record<string, unknown> | undefined> } }).diagnostics.packages?.[SWARM_PACKET.name]
  expect(section, 'the package states its section of the report').toBeDefined()
  const told = section as Record<string, unknown>
  return {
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
