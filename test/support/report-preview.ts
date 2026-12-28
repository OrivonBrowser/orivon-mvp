// The report `orivon://report` previews, read as JSON.
import type { Page } from 'playwright'

/**
 * The text of the page's preview and the report it parses to, or undefined for the report while the preview is still empty. The page draws `#report-preview`
 * with no text and fills it when main has built the report, so a read made between the two finds the empty string, which is no report yet and not a JSON
 * error: poll this inside `waitFor`, whose predicate must not throw. A preview that holds text and is not JSON still throws, since that is a defect to see.
 */
export async function readReportPreview<T = Record<string, unknown>> (page: Page): Promise<{ text: string, report: T | undefined }> {
  const text = (await page.locator('#report-preview').textContent()) ?? ''
  return { text, report: text.trim() === '' ? undefined : JSON.parse(text) as T }
}
