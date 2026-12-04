/**
 * Runs `electron-vite build` with the developer-only grant path compiled in
 * (src/main/dev/dev-grant.ts), so the e2e suite can grant a capability.
 * `npm run test:e2e`'s only build step -- `npm run build`, `npm run smoke`
 * and `npm run package:linux` all go through scripts/build/build-ordinary.mjs
 * instead, which strips this flag even if the calling shell already had it
 * exported, so an ordinary or packaged build never carries the path
 * (scripts/guards/dev-grant-absent.mjs proves it against the compiled
 * output, not just this file's intent).
 *
 * A plain `ORIVON_ENABLE_DEV_GRANT=1 electron-vite build` in package.json
 * would be simpler, but that shell syntax is not portable to Windows'
 * cmd.exe, a supported run-from-source platform (Rule 8) -- and this repo
 * has no dependency like cross-env to paper over that (Rule 8's sibling
 * constraint: zero runtime dependencies). A plain Node script is portable
 * without adding one.
 *
 * A build whose inputs have not changed since the last one is skipped
 * (scripts/build/build-reuse.mjs), also when an ordinary build has used out/ since:
 * this kind then waits in .cache/build/e2e/. ORIVON_FORCE_BUILD=1 builds anyway.
 */
import { buildOrReuse } from './build-reuse.mjs'
import { fetchBundledExtensions } from './fetch-bundled-extensions.mjs'

// A pre-installed package carries the `.crx` of each extension this fetches, and a build fails naming the fetch when one is missing, so the fetch runs here, before the build.
for (const failure of await fetchBundledExtensions()) console.error(`[build] ${failure}`)

process.exit(buildOrReuse({
  root: process.cwd(),
  kind: 'e2e',
  env: { ...process.env, ORIVON_ENABLE_DEV_GRANT: '1' }
}))
