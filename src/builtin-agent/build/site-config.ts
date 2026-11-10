// The one file that says how a folder of the workspace is built: `site.json` in the site's folder. A template writes it, and the model may edit it.
import { checkPath } from '../workspace/paths.js'

export interface SiteConfig {
  /** The file bundled into the site's script, as a path relative to the site's folder; null for a site that is copied as it stands. */
  readonly entry: string | null
}

export type SiteConfigRead =
  | { readonly ok: true, readonly config: SiteConfig }
  | { readonly ok: false, readonly words: string }

const NO_FILE: SiteConfigRead = { ok: true, config: { entry: null } }

/** What `site.json` says, or why it cannot be read. A folder without the file is a site with nothing to bundle. */
export function readSiteConfig (text: string | undefined): SiteConfigRead {
  if (text === undefined) return NO_FILE
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, words: 'site.json is not valid JSON. It should look like {"entry": "src/main.jsx"}, or {} for a site that is copied as it stands.' }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ok: false, words: 'site.json must hold one object, such as {"entry": "src/main.jsx"} or {}.' }
  const entry = (parsed as { entry?: unknown }).entry
  if (entry === undefined) return NO_FILE
  if (typeof entry !== 'string') return { ok: false, words: 'In site.json, "entry" must be the path of a file in this folder, such as "src/main.jsx".' }
  const checked = checkPath(entry)
  return checked.ok ? { ok: true, config: { entry: checked.path } } : { ok: false, words: `In site.json, "entry" cannot be used: ${checked.words}` }
}
