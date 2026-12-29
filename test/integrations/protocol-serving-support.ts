// What the serving spec reads of a page of a claimed scheme: a fetch made from inside the page, the page a tab shows, and the loading screen.
import type { ElectronApplication, Page } from 'playwright'
import { evaluateRetrying, tabViews, waitFor } from '../support/smoke-helpers.mjs'

/** What a same-origin fetch of `path` saw. `letters`: every byte of the body is the letter the fixture's generated bodies hold at its place (97 plus the place by 26), counted from `from`. */
export interface Probe {
  readonly status: number
  readonly redirected: boolean
  readonly url: string
  readonly headers: Record<string, string>
  readonly bytes: number
  readonly text: string
  readonly letters: boolean
}

export async function probe (view: Page, path: string, headers: Record<string, string> = {}, from = 0): Promise<Probe> {
  return await view.evaluate(async ([target, extra, start]) => {
    const res = await fetch(target as string, { headers: extra as Record<string, string>, cache: 'no-store' })
    const body = new Uint8Array(await res.arrayBuffer())
    const first = start as number
    let letters = true
    for (let i = 0; i < body.length && letters; i++) letters = body[i] === 97 + ((first + i) % 26)
    return {
      status: res.status,
      redirected: res.redirected,
      url: res.url,
      headers: Object.fromEntries(res.headers.entries()),
      bytes: body.length,
      text: new TextDecoder().decode(body.subarray(0, 300)),
      letters
    }
  }, [path, headers, from] as const)
}

export interface ShownPage {
  readonly title: string
  readonly text: string
  /** The words of the line an error page gives the integration, with its name. */
  readonly says: string | undefined
  readonly retry: boolean
}

/** What a loaded document says: its title, its text, the integration's line of an error page, and whether it offers another try. */
export async function readPage (view: Page): Promise<ShownPage> {
  return await evaluateRetrying(view, () => ({
    title: document.title,
    text: document.body.innerText,
    says: document.querySelector('.says')?.textContent ?? undefined,
    retry: document.querySelector('a.retry') !== null
  }))
}

/** The page of the tab whose address starts with `prefix`, once it has loaded; undefined when no tab comes to hold one. */
export async function shownPage (app: ElectronApplication, chrome: Page, prefix: string, timeoutMs = 30_000): Promise<ShownPage | undefined> {
  if (!await waitFor(() => (tabViews(app, chrome) as Page[]).some((view) => view.url().startsWith(prefix)), timeoutMs)) return undefined
  const view = (tabViews(app, chrome) as Page[]).find((candidate) => candidate.url().startsWith(prefix)) as Page
  await view.waitForLoadState('load')
  return await readPage(view)
}

/** What the loading screen says now: whose step it is and its line. */
export async function readScreen (screen: Page): Promise<{ readonly by: string, readonly detail: string }> {
  return await screen.evaluate(() => ({
    by: document.querySelector('.loading-screen-by')?.textContent ?? '',
    detail: document.querySelector('.loading-screen-detail')?.textContent ?? ''
  }))
}
