/**
 * `npm run dev`. It sets ORIVON_WINDOW_NO_FOCUS=1, so a dev launch does not
 * steal keyboard focus (docs/development/setup.md "The no-focus switch"), and
 * ORIVON_DEV_ORIGINS=1, developer mode (src/main/dev/dev-mode.ts): `.eth`
 * names and Inspect Element. Only this script sets it, never `npm start`.
 *
 * Every launch runs on a fresh profile (scripts/run/dev-profile.mjs), so a dev
 * launch never touches or hands over to the profile `npm start` and a packaged
 * build use (setup.md "The dev profile"). ORIVON_INTRO is `always`, or `off` under
 * --skip-intro (setup.md "The welcome screen"); every other argument after
 * `npm run dev --` goes to Electron.
 *
 * It runs the finished build, made only when a build input changed (scripts/build/build-reuse.mjs), so a second
 * launch starts at once and each page of the shell is one file, as in a package. `--hot` runs electron-vite's dev
 * server instead, for editing a page under src/renderer/ with hot reload: slower to start, and slow to open a page.
 *
 * NO `--watch` under `--hot`, deliberately: a main-process or preload edit does NOT appear until the launch is
 * restarted, and a half-applied change (renderer hot-reloaded, main stale) looks like a bug in the feature --
 * restart before believing it. Why, in setup.md.
 *
 * A script, not `VAR=1 electron-vite dev` in package.json: that syntax fails in
 * Windows' cmd.exe (Rule 8). `electron-vite` comes from node_modules/.bin, on
 * PATH under npm, not npx; scripts/lib/cli.mjs's `spawnCommandSync` is what makes
 * its .cmd shim launchable on Windows.
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnCommandSync } from '../lib/cli.mjs'
import { buildOrReuse } from '../build/build-reuse.mjs'
import { fetchBundledExtensions, prepareBundledExtensions } from '../build/fetch-bundled-extensions.mjs'
import { fetchBareRuntime } from '../build/fetch-bare-runtime.mjs'
import { fetchLocalNodes } from '../build/fetch-local-nodes.mjs'
import { devSwitches, makeDevProfile, removeWhenDone, sweepDevProfiles } from './dev-profile.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const passed = process.argv.slice(2)
const hot = passed.includes('--hot') || process.env.npm_config_hot === 'true'
const skipIntro = passed.includes('--skip-intro') || process.env.npm_config_skip_intro === 'true'
const intro = skipIntro ? 'off' : process.env.ORIVON_INTRO ?? 'always'
sweepDevProfiles()
// What a launch needs and git ignores: the bundled extensions a new profile installs, the local nodes' files, and the
// Bare runtime that starts a Pear desktop app's worker. Side by side, since each only checks its own files once they
// are here. A failed fetch costs only what it brings, which then says why it is off.
const fetched = await Promise.all([fetchBundledExtensions().then(async (failures) => [...failures, ...await prepareBundledExtensions()]), fetchLocalNodes(), fetchBareRuntime()])
for (const failure of fetched.flat()) console.error(`[dev] ${failure}`)
const { switches, profile } = devSwitches(passed, () => makeDevProfile())
if (profile !== null) console.error(`[dev] fresh profile for this launch: ${profile}`)

// Ctrl+C, or a closed terminal, reaches electron-vite and Electron on its own; this process outlives them to delete the profile.
for (const signal of ['SIGINT', 'SIGHUP']) process.on(signal, () => {})
const env = { ...process.env, ORIVON_WINDOW_NO_FOCUS: '1', ORIVON_DEV_ORIGINS: '1', ORIVON_INTRO: intro }
const status = hot ? spawnCommandSync('electron-vite', ['dev', '--', ...switches], { env }).status : runBuilt()
if (profile !== null && !removeWhenDone(profile)) {
  console.error(`[dev] kept ${profile}: a browser opened from this launch still runs on it. The next npm run dev deletes it`)
}
process.exit(status ?? 1)

/** Electron on out/, built first when it is not the build of these sources. A dev launch never carries the developer-only grant path. */
function runBuilt () {
  const own = { ...env }
  delete own.ORIVON_ENABLE_DEV_GRANT
  delete own.ELECTRON_RUN_AS_NODE
  const built = buildOrReuse({ root: ROOT, kind: 'ordinary', env: own })
  if (built !== 0) return built
  return spawnSync(createRequire(import.meta.url)('electron'), [ROOT, ...switches], { env: own, stdio: 'inherit' }).status
}
