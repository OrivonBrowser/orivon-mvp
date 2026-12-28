// The manifest of the ENS site: `assets` lists every file but the entry and the manifest, as a site's does, and the integrations are the resolver, which only reads, and the record page, which
// changes a name on a sheet the person confirms. Read by the build, which writes it, so it imports nothing of `main/`.
import { ENS_DECLARATION, ENS_PACKAGE, ENS_SUMMARY, ENS_TITLE, ENS_VERSION } from './integration/declaration.js'
import { ENS_RECORDS_DECLARATION, ENS_RECORDS_ENTRY } from './records/declaration.js'

export function ensManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: ENS_PACKAGE,
    name: ENS_TITLE,
    version: ENS_VERSION,
    entry: ENS_RECORDS_ENTRY,
    assets: paths.filter((path) => path !== ENS_RECORDS_ENTRY),
    capabilities: {},
    package: { summary: ENS_SUMMARY, gui: ENS_RECORDS_ENTRY },
    integrations: [ENS_DECLARATION, ENS_RECORDS_DECLARATION]
  }, null, 2)
}
