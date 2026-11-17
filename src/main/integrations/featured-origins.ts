// The origins a page of an app Orivon Featured asks from. A package added through `orivon.integrations.install` by one of these is the only kind
// the usage statistics count (`package-counts.ts`): a name a person made for themselves would single them out, and a site the browser lists in its
// own Featured row is a public place that offers packages to anyone. A test build may name more origins in `ORIVON_TEST_FEATURED_ORIGINS`, a list
// separated by commas, so a spec can be a Featured app from this computer; the variable is read only where the compiled-in flag the developer grant
// uses is set, and scripts/check-dev-grant-absent.mjs looks for its name in an ordinary build.
import { FEATURED_APPS } from './builtins/catalogue.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** `https://<id>.orivonstack.eth` for each Featured app: the origin of a page at the app's `ipfs://<id>.orivonstack.eth` address. */
const shipped = (): readonly string[] => FEATURED_APPS.map((app) => `https://${app.id}.orivonstack.eth`)

let held: ReadonlySet<string> | undefined

export function featuredOrigins (env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  if (held !== undefined && env === process.env) return held
  const asked = SEAM_ENABLED ? (env['ORIVON_TEST_FEATURED_ORIGINS'] ?? '').split(',').map((origin) => origin.trim()).filter((origin) => origin !== '') : []
  const origins = new Set([...shipped(), ...asked])
  if (env === process.env) held = origins
  return origins
}
