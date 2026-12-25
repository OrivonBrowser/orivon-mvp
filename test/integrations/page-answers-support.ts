// What each page a tab showed was answered with, from the moment a spec asks for it: a failure page that came and went while the spec waited for the site leaves no other trace.
import type { ElectronApplication } from 'playwright'

interface Shown { readonly url: string, readonly status: number }

/** Starts writing down the status of every page the open tabs and those opened later show. */
export async function recordAnswers (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electron, webContents }) => {
    const shown: Shown[] = []
    ;(globalThis as unknown as { __pageAnswers: Shown[] }).__pageAnswers = shown
    const watch = (contents: Electron.WebContents): void => { contents.on('did-navigate', (_event, url, status) => { shown.push({ url, status }) }) }
    for (const contents of webContents.getAllWebContents()) watch(contents)
    electron.on('web-contents-created', (_event, contents) => { watch(contents) })
  })
}

/** The statuses of the pages shown at an address that starts with `prefix`, in order. */
export async function answersOf (app: ElectronApplication, prefix: string): Promise<number[]> {
  const shown = await app.evaluate(() => (globalThis as unknown as { __pageAnswers: Shown[] }).__pageAnswers)
  return shown.filter(({ url }) => url.startsWith(prefix)).map(({ status }) => status)
}
