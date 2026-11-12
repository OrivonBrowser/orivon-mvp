// What the specs of link schemes share: the programs on PATH that stand in for the system's openers, the recorder a page's own
// `window.open` of a link ends in, and a read of the links an app's page was sent.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { evaluateRetrying, waitFor } from '../support/smoke-helpers.mjs'

/** Whether a link launched through Chromium's opener can be observed: only Linux runs a program found on PATH. */
export const OPENERS_ON_PATH = process.platform !== 'win32' && process.platform !== 'darwin'

/** `xdg-open` and its siblings on PATH, recording what they are given and launching nothing. `scratch` takes the folder, for the spec to remove. */
export function stubOpeners (scratch: string[]): { dir: string, launched: () => string } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-e2e-openers-'))
  scratch.push(dir)
  const log = join(dir, 'launched.log')
  for (const name of ['xdg-open', 'gio', 'gnome-open', 'kde-open', 'kde-open5', 'exo-open', 'gvfs-open']) {
    writeFileSync(join(dir, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexit 0\n`)
    chmodSync(join(dir, name), 0o755)
  }
  return { dir, launched: () => { try { return readFileSync(log, 'utf8') } catch { return '' } } }
}

/** Replaces `shell.openExternal`, the call a page's own `window.open` of a link ends in, with a recorder that launches nothing. */
export async function stubOpenExternal (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = (async (url: string) => { g.__opened.push(url) }) as typeof shell.openExternal
  })
}

/** What the recorder from `stubOpenExternal` was given. */
export const openedBySystem = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)

/** The links an app's page was sent, as its script kept them in `window.__links`. */
export const linksOf = async (view: Page): Promise<string[]> => await evaluateRetrying(view, () => (window as unknown as { __links?: string[] }).__links ?? [])

/** Brings the tab `siteTab` holding the page `siteView` back in front, after a link opened another. */
export async function backToSite (chrome: Page, siteView: Page, siteTab: string | undefined): Promise<void> {
  await chrome.click(`.tab[data-id="${String(siteTab)}"]`)
  await waitFor(async () => (await evaluateRetrying(siteView, () => document.visibilityState)) === 'visible')
}
