// Which sites this run adds at a profile's first start, and the snapshot each is added from. An ordinary build adds the sites its list names.
// A test build adds none unless a spec asks (`ORIVON_TEST_PREINSTALLED_SITES`: `list` for the sites the build lists, or the path of a JSON file
// holding `{ sites: [{ site, snapshot }] }`), so a spec that is about something else starts from the profile it always did. The variable is read
// only where the compiled-in flag the developer grant uses is set: scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build.
import { readFileSync } from 'node:fs'
import { embeddedSnapshots } from './embedded.js'
import { PREINSTALLED_SITES } from './sites.js'
import type { PreinstalledSite } from './sites.js'
import type { EmbeddedSnapshot } from './snapshot.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface ListedSite {
  readonly site: PreinstalledSite
  /** Absent when the build embedded none for the site, which refuses it where it is tried. */
  readonly snapshot: EmbeddedSnapshot | undefined
}

function compiled (): readonly ListedSite[] {
  const carried = embeddedSnapshots()
  return PREINSTALLED_SITES.map((site) => ({ site, snapshot: carried.find((snapshot) => snapshot.folder === site.folder) }))
}

export function listedSites (env: NodeJS.ProcessEnv = process.env): readonly ListedSite[] {
  if (!SEAM_ENABLED) return compiled()
  const asked = env['ORIVON_TEST_PREINSTALLED_SITES']?.trim()
  if (asked === undefined || asked === '') return []
  if (asked === 'list') return compiled()
  return (JSON.parse(readFileSync(asked, 'utf8')) as { readonly sites: readonly ListedSite[] }).sites
}
