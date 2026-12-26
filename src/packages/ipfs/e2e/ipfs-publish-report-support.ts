// What the specs of the IPFS package's publish and address groups read of what the node's page counted: the package's section of the bug report (`packages.ipfs`), which the page tells the browser and the report states.
// The counts reach the browser within a couple of seconds of the call that made them, so a spec reads the section until it holds what it waits for.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { PUBLISH_GROUPS } from '../publish-report.js'
import type { PublishGroup, PublishOutcome } from '../publish-report.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { openIntegrations, openPlace } from '../../../../test/support/integrations-page-support.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../../../../test/support/web3site-data-support.js'
import { NODE_ID } from '../integration/tests/ipfs-rows.test-helpers.js'

/** The package's section as the report states it: the reading of being reached, how many names sites keep put again, and the counts of each group by how its calls ended (a group no call ended in reads as none). */
export interface PublishSectionReading {
  readonly reach: string
  readonly reason: string
  /** The way to reach this computer: `via` is how the node was last started to be reached, `none` for a node not started to publish. */
  readonly way: { readonly via: 'port' | 'punch' | 'none' }
  readonly kept: number
  readonly announces: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly withdrawals: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly lists: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly keys: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly names: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly puts: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly previews: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly copies: Readonly<Partial<Record<PublishOutcome, number>>>
}

/** The whole text of the report as the page shows it before anything is sent; the tab it opened in is closed again. */
export async function readReportText (app: ElectronApplication, chrome: Page): Promise<string> {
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

/** The section of the report as the page shows it before anything is sent; the tab it opened in is closed again. */
export async function readPublishSection (app: ElectronApplication, chrome: Page): Promise<PublishSectionReading> {
  const text = await readReportText(app, chrome)
  const section = (JSON.parse(text) as { diagnostics: { packages?: { ipfs?: PublishSectionReading } } }).diagnostics.packages?.ipfs
  expect(section, 'the package states its section of the report').toBeDefined()
  // A group no call ended in is left out of the section, so it reads as no counts.
  return { ...section, ...Object.fromEntries(PUBLISH_GROUPS.map((group) => [group, (section as Partial<PublishSectionReading>)[group] ?? {}])) } as PublishSectionReading
}

/** The section once `ok` holds of it, for counts the page tells a moment after the call that made them. */
export async function publishSectionWhere (app: ElectronApplication, chrome: Page, ok: (section: PublishSectionReading) => boolean, attempts = 12): Promise<PublishSectionReading> {
  let last = await readPublishSection(app, chrome)
  for (let attempt = 0; attempt < attempts && !ok(last); attempt++) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 1_000) })
    last = await readPublishSection(app, chrome)
  }
  return last
}

/** What `group` gained between two readings, for the outcomes it gained. */
export function gained (before: PublishSectionReading, after: PublishSectionReading, group: PublishGroup): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [outcome, count] of Object.entries(after[group])) if (count !== (before[group][outcome as PublishOutcome] ?? 0)) out[outcome] = count - (before[group][outcome as PublishOutcome] ?? 0)
  return out
}

/**
 * What the node's integration states as its standing condition, read where the person reads it: the node's card in the Health view of Integrations (the card's words, which
 * begin with the integration's own). Undefined while the node has no card there. The tab the page opened in is closed again.
 */
export async function readReachCondition (app: ElectronApplication, chrome: Page): Promise<string | undefined> {
  const page = await openIntegrations(app, chrome, '/')
  const tab = await activeTabId(chrome)
  try {
    await openPlace(page, 'Health')
    await page.waitForSelector('h2.type-title:has-text("Health")')
    const card = page.locator(`.health-card[data-id="${NODE_ID}"]`)
    if (!await waitFor(async () => await card.count() > 0, 4_000)) return undefined
    return (await card.locator('.card-words').first().textContent()) ?? undefined
  } finally {
    await closeSiteTab(app, chrome, tab, 'orivon://settings')
  }
}

/** Reads the node's standing condition until it satisfies `ok`, as often as `withinMs` allows: the page looks at who can reach the node every fifteen seconds. */
export async function reachConditionWhere (app: ElectronApplication, chrome: Page, ok: (words: string | undefined) => boolean, withinMs = 75_000): Promise<string | undefined> {
  let last = await readReachCondition(app, chrome)
  const until = Date.now() + withinMs
  while (!ok(last) && Date.now() < until) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 3_000) })
    last = await readReachCondition(app, chrome)
  }
  return last
}
