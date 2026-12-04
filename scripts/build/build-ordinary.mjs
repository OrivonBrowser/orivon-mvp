/**
 * Runs `electron-vite build` with the developer-only grant path
 * (src/main/dev/dev-grant.ts) guaranteed absent, regardless of what
 * ORIVON_ENABLE_DEV_GRANT happens to already be set to in the calling shell.
 *
 * `npm run build`, `npm run package:linux` and `npm start` -- every command
 * that produces or launches what actually ships -- go through this rather
 * than a bare `electron-vite build`, so a leftover ambient value (a
 * forgotten export, a stale CI variable) cannot silently carry the
 * dev-grant path into a real build the way a bare `electron-vite build`
 * would: electron.vite.config.ts trusts process.env.ORIVON_ENABLE_DEV_GRANT
 * exactly as it finds it, with no other gate. `npm start` runs this script
 * and then `electron-vite preview --skipBuild`: `electron-vite preview`
 * alone rebuilds from the ambient env on its own, bypassing this script
 * entirely, which is exactly the gap `--skipBuild` closes. scripts/
 * guards/dev-grant-absent.mjs runs this SAME script (rather than
 * reimplementing the stripping) for its own verification build, so it is
 * proving the exact command a real build runs.
 *
 * A build whose inputs have not changed since the last one is skipped
 * (scripts/build/build-reuse.mjs). An e2e build in out/ is never reused for this
 * one: it waits in .cache/build/e2e/, which guards/dev-grant-absent.mjs never
 * scans. ORIVON_FORCE_BUILD=1 builds anyway.
 */
import { buildOrReuse } from './build-reuse.mjs'
import { fetchBundledExtensions } from './fetch-bundled-extensions.mjs'

// A pre-installed package carries the `.crx` of each extension this fetches, and a build fails naming the fetch when one is missing, so the fetch runs here, before the build.
for (const failure of await fetchBundledExtensions()) console.error(`[build] ${failure}`)

const env = { ...process.env }
delete env.ORIVON_ENABLE_DEV_GRANT

process.exit(buildOrReuse({ root: process.cwd(), kind: 'ordinary', env }))
