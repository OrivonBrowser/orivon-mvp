// What the specs of the IPFS package's publish and address groups read of what the node's page counted: the package's section of the bug report (`packages.ipfs`), which the page tells the browser and the report states.
// The counts reach the browser within a couple of seconds of the call that made them, so a spec reads the section until it holds what it waits for.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import type { PublishGroup, PublishOutcome } from '../publish-report.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'

/** The package's section as the report states it: the reading of being reached, how many names sites keep put again, and the counts of each group by how its calls ended. */
export interface PublishSectionReading {
  readonly reach: string
  readonly reason: string
  readonly kept: number
  readonly announces: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly withdrawals: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly lists: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly keys: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly names: Readonly<Partial<Record<PublishOutcome, number>>>
  readonly puts: Readonly<Partial<Record<PublishOutcome, number>>>
}

/** The `diagnostics` of the report as the page shows it before anything is sent; the tab it opened in is closed again. */
async function readDiagnostics (app: ElectronApplication, chrome: Page): Promise<{ publishing: { relaySet: boolean, reach: { portOpening: boolean, mapping: string, via: string, fellBack: string } }, packages?: { ipfs?: PublishSectionReading } }> {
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
  return (JSON.parse(text) as { diagnostics: Awaited<ReturnType<typeof readDiagnostics>> }).diagnostics
}

/** The section of the report as the page shows it before anything is sent. */
export async function readPublishSection (app: ElectronApplication, chrome: Page): Promise<PublishSectionReading> {
  const section = (await readDiagnostics(app, chrome)).packages?.ipfs
  expect(section, 'the package states its section of the report').toBeDefined()
  return section as PublishSectionReading
}

/** What the report says of publishing as a whole: the package's section, with the browser's own block (whether a relay is set, the way to reach this computer and how the node was started) joined to its reading of being reached. */
export interface PublishingReading extends Omit<PublishSectionReading, 'reach' | 'reason'> {
  readonly relaySet: boolean
  readonly reach: { readonly portOpening: boolean, readonly mapping: string, readonly via: string, readonly fellBack: string, readonly reach: string, readonly reason: string }
}

export async function readPublishing (app: ElectronApplication, chrome: Page): Promise<PublishingReading> {
  const { publishing, packages } = await readDiagnostics(app, chrome)
  expect(packages?.ipfs, 'the package states its section of the report').toBeDefined()
  const { reach, reason, ...counts } = packages?.ipfs as PublishSectionReading
  return { ...counts, relaySet: publishing.relaySet, reach: { ...publishing.reach, reach, reason } }
}

/** The section once `ok` holds of it, for counts the page tells a moment after the call that made them. */
export async function publishSectionWhere (app: ElectronApplication, chrome: Page, ok: (section: PublishSectionReading) => boolean): Promise<PublishSectionReading> {
  let last = await readPublishSection(app, chrome)
  for (let attempt = 0; attempt < 12 && !ok(last); attempt++) {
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
