// What the specs of an installed app in a partition of its own after an accepted update share: the fixture site as the
// developer-only serving hook takes it, the move of the pin to another build (the call an install makes once the pin has landed),
// and a page opened from a tab.
import type { ElectronApplication } from 'playwright'
import type { Manifest } from '../../src/contracts/index.js'
import { serveApp } from '../node-runtime/pinned-app.js'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The address `https.connect` is granted: the site declares it, so its page has a grant to read back. */
const GRANTED_HOSTS = ['api.example.com:443']

/**
 * Pins the site `files` (a fixture's path -> content, the manifest among them) at `origin` and serves it from the pin in the
 * origin's own partition, granting what the manifest declares. Called again with another build's files it moves the pin to that
 * build and serves it again, which is what an install does once it has written the new pin: the one call that makes the earlier
 * build's workers and Cache Storage go.
 */
export async function pinBuild (app: ElectronApplication, origin: string, site: Record<string, string>): Promise<{ granted: boolean, registered: boolean }> {
  const manifest = JSON.parse(site['.well-known/orivon.json'] ?? '{}') as Manifest
  const files: Record<string, Uint8Array> = {}
  for (const [path, content] of Object.entries(site)) {
    if (path !== '.well-known/orivon.json') files[`/${path}`] = encode(content)
  }
  return await serveApp(app, origin, manifest, 'https.connect', files, GRANTED_HOSTS)
}

/** Has the newest tab at `url` open `target` in a new window, the way a page's own script does, with the gesture a click gives it. */
export async function openFromPage (app: ElectronApplication, url: string, target: string): Promise<void> {
  await app.evaluate(async ({ webContents }, [address, opened]) => {
    const tab = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    await tab?.executeJavaScript(`window.open(${JSON.stringify(opened)}, '_blank'); true`, true)
  }, [url, target] as const)
}
