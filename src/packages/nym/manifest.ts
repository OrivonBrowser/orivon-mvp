// The manifest of the packet's site: `assets` lists every file but the entry and the manifest, as a site's does.
import { GUI_PAGE, PAGE_ENTRY } from './paths.js'
import { NYM_APP_ID, NYM_DECLARATION, NYM_ID, NYM_NAME, NYM_SUMMARY, NYM_VERSION } from './declaration.js'

export function nymManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: NYM_APP_ID,
    name: NYM_NAME,
    version: NYM_VERSION,
    entry: PAGE_ENTRY,
    assets: paths.filter((path) => path !== PAGE_ENTRY),
    capabilities: {},
    package: { summary: NYM_SUMMARY, gui: GUI_PAGE, guiHost: NYM_ID },
    integrations: [NYM_DECLARATION]
  }, null, 2)
}
