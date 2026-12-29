// The log lines `orivon://report` would send, read from the page's own preview as a person reads it: the report opened from the chrome, or read again when it is already open.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { waitFor } from './smoke-helpers.mjs'

/**
 * Opens `orivon://report` (or reloads it when it is open) and returns the lines of its log, once `wanted` accepts them or the wait ends: main writes a line to the ring before the preview is built, but a
 * report that was open before the line was written has to be read again.
 */
export async function reportedLog (app: ElectronApplication, chrome: Page, wanted: (lines: string[]) => boolean = () => true, timeoutMs = 15_000): Promise<string[]> {
  const reports = (): Page[] => app.windows().filter((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  const open = reports().at(-1)
  if (open === undefined) {
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    expect(await waitFor(() => reports().length > 0), 'orivon://report did not open').toBe(true)
  } else {
    await open.reload()
  }
  const page = reports().at(-1) as Page
  await page.waitForSelector('#report-what')
  let lines: string[] = []
  await waitFor(async () => {
    const text = (await page.locator('#report-preview').textContent()) ?? ''
    try {
      lines = (JSON.parse(text === '' ? '{}' : text) as { log?: string[] | null }).log ?? []
    } catch {
      lines = []
    }
    return wanted(lines)
  }, timeoutMs)
  return lines
}
