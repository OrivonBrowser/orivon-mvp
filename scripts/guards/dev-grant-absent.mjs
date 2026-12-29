/**
 * Fails if the developer-only grant path (src/main/dev/dev-grant.ts) is
 * reachable in an ordinary build -- the same one `npm run build` and
 * `npm run package:linux` produce.
 * It must exist only for `npm run test:e2e`, the sole caller that sets
 * ORIVON_ENABLE_DEV_GRANT (scripts/build/build-e2e.mjs).
 *
 * HOW: grep out/ as it stands, then run scripts/build/build-ordinary.mjs FOR REAL
 * -- the exact command `npm run build`/`npm run package:linux` run, not a
 * reimplementation -- and grep again. Both scans are load-bearing and they
 * catch different things: the rebuild catches a `define` the bundler failed
 * to fold, a stray second call site, or build-ordinary.mjs no longer being
 * what `build` runs; the scan BEFORE it catches a dev-enabled artefact
 * already sitting in out/, which the rebuild would otherwise overwrite and
 * report clean. See tests/dev-grant-absent.test.ts for the case that proves
 * the second scan is not redundant.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isInvokedDirectly, relativeToRoot } from '../lib/cli.mjs'

/**
 * Every dev-only global gated behind `__ORIVON_DEV_GRANT_ENABLED__` -- each
 * present in compiled output only if its path survived into it.
 *
 * A LIST, not one constant, and that is the point: this guard was written
 * against a single hook and silently stopped covering the whole flag the
 * moment a second one was added behind it. **Add the global's name here in
 * the same change that adds the global**, or the build proves nothing about
 * it; its test reads `src/` and fails on an `ORIVON_TEST_*` or `__orivonDev*`
 * name that is missing. The flag they share is what makes one list correct -- anything gated
 * on a different flag needs its own reasoning, not an extra entry here.
 */
export const DEV_MARKERS = [
  '__orivonDevGrant', '__orivonDevRegisterServing', '__orivonDevRevoke', '__orivonDevEthFixtures',
  '__orivonDevStoreTestSeam', '__orivonDevExtensionsStore', '__orivonDevExtensionsInstall',
  '__orivonDevViewBackgrounds', '__orivonDevPopoverShown', '__orivonDevSidePanel', '__orivonDevSignInTestSeam',
  'ORIVON_TEST_SIGN_IN_HOSTS', '__orivonSweepNow', '__orivonSleepIgnoreCapture',
  '__orivonDevPasswordStorage', 'ORIVON_TEST_PASSWORD_KEYRING',
  'ORIVON_TEST_IMPORT_HOME', 'ORIVON_TEST_SUGGEST_URL', 'ORIVON_TEST_VERIFIER_START_DELAY_MS', 'ORIVON_TEST_LOCAL_POINTER',
  '__orivonDevDisplayChooser', 'ORIVON_TEST_DEFAULT_BROWSER', '__orivonDevDefaultBrowser', '__orivonDevDefaultBrowserAskNow',
  'ORIVON_TELEMETRY_HOME', 'ORIVON_TELEMETRY_URL', 'ORIVON_TELEMETRY_TICK_MS', 'ORIVON_TELEMETRY_ASSUME_ACTIVE',
  'ORIVON_TEST_RELEASE_NOTES', '__orivonDevSiteStorage', 'ORIVON_TEST_RECORD_URLS_ON_LOOPBACK', 'ORIVON_TEST_ETH_RPC', 'ORIVON_TEST_ETH_PROVEN_BLOCK', 'ORIVON_TEST_NODE_RPC', 'ORIVON_TEST_NAMES_IN_PLACE_OF', 'orivon-dev-fixture-node', 'orivon-dev-fixture-names', '__orivonDevAskQuestion',
  '__orivonDevGrantCode', 'ORIVON_TEST_INTEGRATION_LOOPBACK', '__orivonDevIntegrationInstall', '__orivonDevIntegrationHostSeal',
  '__orivonDevIntegrationHosting', 'ORIVON_TEST_REVOCATIONS_URL', 'ORIVON_TEST_UPDATE_RELEASE', '__orivonDevUpdateCheckNow', 'ORIVON_TEST_UPDATE_NAME_URL', 'ORIVON_TEST_UPDATE_GITHUB_URL', 'ORIVON_TEST_UPDATE_KEY', 'ORIVON_TEST_UPDATE_INSTALLER', '__orivonDevComponent', '__orivonDevCatalogue',
  '__orivonDevThirdPartyTunnel', '__orivonDevIntegrations', '__orivonDevTabTunnel', '__orivonDevAskConfirmation', 'ORIVON_TEST_INTEGRATION_IDLE_MS', 'ORIVON_TEST_BITCOIN_NETWORK', 'ORIVON_TEST_INTEGRATION_SERVERS',
  '__orivonDevWebauthnProbe', '__orivonDevWebauthnShim', 'ORIVON_DEV_WEBAUTHN_PROBE', 'orivon-dev:webauthn-probe',
  '__orivonDevWallet', 'ORIVON_TEST_WALLET_MNEMONIC', '__orivonDevPayments', 'ORIVON_TEST_PAYMENTS_POLL_MS', '__orivonDevWebFetch', '__orivonDevNameChanges',
  '__orivonDevNetworkService', 'ORIVON_TEST_NETWORK_SERVICE_REAPPLY_DELAY_MS', 'ORIVON_TEST_NETWORK_SERVICE_HOLD_BOUND_MS',
  'ORIVON_TEST_NAME_RELAY_DOH_URL', '__orivonDevProxySetDelayMs', '__orivonDevBridgePrimingDelayMs', 'ORIVON_TEST_NAME_FRONT_LOOPBACK', 'ORIVON_TEST_NAME_FRONT_LOOPBACK_PORT', '__orivonDevFrontEndpoints', 'ORIVON_TEST_SYSTEM_LINK_APPS',
  '__orivonDevFoundDomains', '__orivonDevNameRouterProbe', 'ORIVON_TEST_NAME_ROUTER_FEED_DELAY_MS', 'ORIVON_TEST_NAME_ROUTER_PROBE_HOST', 'ORIVON_TEST_NAME_ROUTER_PROBE_CHILD', 'ORIVON_TEST_PREINSTALLED_SITES', 'ORIVON_TEST_PACKET_CHECKS', '__orivonDevAskInstallSheet', 'ORIVON_TEST_FEATURED_ORIGINS', 'ORIVON_TEST_ROWS_OFF', 'ORIVON_TEST_INTEGRATION_VALUES', '__orivonDevStartup', 'ORIVON_TEST_WEB_READY_DELAY_MS', 'ORIVON_TEST_NO_PAINT_HOLD', 'ORIVON_TEST_PACKETS_HOLD_MS', 'ORIVON_TEST_PUT_BACK_HOLD_MS',
  '__orivonDevWindowSystemEnd', 'ORIVON_TEST_WINDOW_LARGER_THAN_SCREEN', 'ORIVON_TEST_IPFS_NODE', 'ORIVON_TEST_CLOCK_OFFSET_MS',
  'ORIVON_TEST_BACKGROUND_PIN_DELAY_MS', 'ORIVON_TEST_BEACON_APIS', 'ORIVON_TEST_CHECKPOINT_ROOT_APIS', 'ORIVON_TEST_DICTIONARY_URL',
  'ORIVON_TEST_DNS_SERVERS', 'ORIVON_TEST_DOH', 'ORIVON_TEST_ETH_FIXTURES', 'ORIVON_TEST_ETH_FIXTURES_NEED_CHECKPOINT',
  'ORIVON_TEST_ETH_NOT_SYNCED_MS', 'ORIVON_TEST_ETH_RPCS', 'ORIVON_TEST_IPFS_GATEWAYS',
  'ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS', 'ORIVON_TEST_LIGHT_BEACONS', 'ORIVON_TEST_SCORE_ANSWER_KEPT_MS', 'ORIVON_TEST_SHIPPED_CHECKPOINT_AGE_DAYS',
  'ORIVON_TEST_STORE_BASE_URL', 'ORIVON_TEST_STORE_PUBLISHER_KEY_HASH', 'ORIVON_TEST_SWARM_ENDPOINTS', 'ORIVON_TEST_UPDATE_WATCH_MS',
  'ORIVON_TEST_PAYMENTS_RECEIPTS', 'ORIVON_TEST_PAYMENT_RULES', 'ORIVON_TEST_ROUTER_MAPPING', 'ORIVON_TEST_SCORE_FILTERS_DELAY_MS', 'ORIVON_TEST_SCORE_MARKS_DELAY_MS'
]

/** Retained as the single-marker name earlier callers import. */
export const DEV_GRANT_MARKER = DEV_MARKERS[0]

/** Where `electron-vite build` writes compiled output (electron.vite.config.ts has no `outDir` override). */
const OUTPUT_DIR = 'out'

/**
 * @param {string} root Repository root.
 * @param {{ build?: () => void, outputDir?: string }} [opts] `build` runs an
 *   ordinary (flag-unset) build; overridable so this guard's own test does
 *   not have to invoke a real electron-vite build. `outputDir` is scanned
 *   afterwards, root-relative.
 * @returns {{ ok: boolean, offenders: string[], preExisting: string[], rebuilt: string[] }}
 *   `offenders` is the deduplicated union; `preExisting` and `rebuilt` say which
 *   scan flagged a file, which is what the CLI turns into an accurate message.
 */
export function checkDevGrantAbsent (root, opts = {}) {
  const build = opts.build ?? (() => { runOrdinaryBuild(root) })
  const dir = join(root, opts.outputDir ?? OUTPUT_DIR)

  // Scanned BEFORE the rebuild, and this ordering is the whole guard. build()
  // overwrites out/ with a known-ordinary build, so scanning only afterwards
  // asks "is the build I just made clean" -- which cannot fail. An artefact
  // left by `npm run test:e2e` is dev-enabled and would have passed silently.
  const preExisting = scanFor(root, dir)

  build()
  const rebuilt = scanFor(root, dir)

  const offenders = [...new Set([...preExisting, ...rebuilt])].sort()
  return { ok: offenders.length === 0, offenders, preExisting, rebuilt }
}

/** Every .js file under `dir`, and .json ones (the main build writes a long payload, code included, as JSON: `out/main/embedded/`), carrying ANY marker in DEV_MARKERS, root-relative and sorted. */
function scanFor (root, dir) {
  return collectJsFiles(dir)
    .filter((file) => {
      const text = readSafe(file)
      return DEV_MARKERS.some((marker) => text.includes(marker))
    })
    .map((file) => relativeToRoot(root, file))
    .sort()
}

/** The same command `npm run build` runs -- see scripts/build/build-ordinary.mjs for why it, not a bare `electron-vite build`, is the one to check. */
function runOrdinaryBuild (root) {
  execFileSync(process.execPath, [join(root, 'scripts', 'build', 'build-ordinary.mjs')], { cwd: root, stdio: 'inherit' })
}

function collectJsFiles (dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return [] // no output directory: nothing to scan, nothing to flag
  }
  const files = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...collectJsFiles(full))
    else if (/\.(js|mjs|cjs|json)$/.test(entry.name)) files.push(full)
  }
  return files
}

function readSafe (file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

if (isInvokedDirectly(import.meta.url)) {
  const { ok, offenders, preExisting, rebuilt } = checkDevGrantAbsent(process.cwd())

  if (!ok) {
    console.error('\nThe developer-only grant path is reachable in a build:\n')
    for (const file of offenders) {
      const where = rebuilt.includes(file)
        ? 'produced by the ordinary build'
        : 'left by an earlier dev-enabled build (e.g. npm run test:e2e) -- do not package this tree'
      console.error(`  ${file} -- ${where}`)
    }
    if (preExisting.length > 0 && rebuilt.length === 0) {
      console.error(
        '\nThe ordinary build itself is clean. What is flagged is the artefact that was already in' +
        '\nout/ -- typically left by `npm run test:e2e`, which builds with the dev grant enabled.' +
        '\n\nThis run has ALREADY replaced out/ with a clean ordinary build, so re-running this' +
        '\ncommand will pass. That is expected and is not a flaky check: the first result was' +
        '\ntrue when it was reported, and acting on it is what made the second one true.'
      )
    }
    console.error(
      '\nsrc/main/dev/dev-grant.ts must be compiled out unless ORIVON_ENABLE_DEV_GRANT=1 was set' +
      "\nat build time (electron.vite.config.ts's `define`, scripts/build/build-e2e.mjs): only the" +
      '\ne2e build may let a test grant a capability, never a build that ships.\n'
    )
    process.exit(1)
  }

  console.log(`The developer-only grant path is absent from an ordinary build (scanned ${OUTPUT_DIR}/).`)
}
