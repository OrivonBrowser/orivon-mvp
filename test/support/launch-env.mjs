// What a launch through launch-electron.mjs may do to the machine it runs on: no sound on its speakers, no focus taken
// from whoever is at it, and no window on a Linux desktop outside scripts/run/run-headless.mjs.

/**
 * This machine's audio output is a real, audible desktop: xvfb hides a
 * window, but nothing hides sound -- Chromium's audio service reaches
 * PipeWire/PulseAudio regardless of the virtual display, so a test page
 * that plays a tone (an oscillator, a captured tab) is heard on the
 * owner's real speakers. `PULSE_SERVER=unix:/nonexistent` makes Chromium's
 * PulseAudio client unable to connect, and it falls back to ALSA;
 * `--alsa-output-device=null` points that ALSA fallback at alsa-lib's own
 * null PCM instead of the real card. Audio still runs at real-time rate
 * (capture and `isCurrentlyAudible()` keep working, measured against
 * a tabCapture feasibility probe), only nothing
 * reaches a speaker. `--mute-audio` was not used instead: it can replace
 * the renderer's own sink with a null one and was not verified to leave
 * tab capture intact.
 */
export const SILENT_AUDIO_ENV = { PULSE_SERVER: 'unix:/nonexistent' }
export const SILENT_AUDIO_SWITCH = '--alsa-output-device=null'

/**
 * The no-focus default of a launch: on, so a run never takes focus from whoever is at the machine, except on a
 * macOS CI runner. Nobody sits at one, and macOS gives no window the keyboard while its app is not the active
 * one, so a window shown inactive there leaves every `isFocused()` false and no key reaches a focused page.
 * @param {NodeJS.Platform} platform
 * @param {Record<string, string | undefined>} env
 * @returns {'0' | '1'}
 */
export function noFocusDefault (platform, env) {
  return platform === 'darwin' && env['CI'] === 'true' ? '0' : '1'
}

/**
 * Whether a launch lets the window grow past the screen: on macOS only. AppKit keeps a window's height inside the
 * screen's visible frame, so on a runner whose display is 1024 by 768 a window asked for 800 high is cut to about 737
 * (661 below the chrome), where Windows and Linux hold the 800 (724 below it). The page-level specs and the visual
 * states are written against the 800, so a macOS launch asks the test build for `enableLargerThanScreen`
 * (ORIVON_TEST_WINDOW_LARGER_THAN_SCREEN, src/main/shell/window-frame.ts), which Electron takes only at construction.
 * Nothing is set elsewhere, where the option does not exist.
 * @param {NodeJS.Platform} platform
 * @returns {'1' | undefined}
 */
export function largerThanScreenDefault (platform) {
  return platform === 'darwin' ? '1' : undefined
}

/**
 * Why a launch must not start, or undefined when it may. On a Linux desktop a window only stays off the
 * owner's screen when the launch runs under scripts/run/run-headless.mjs (a virtual display, the desktop's
 * Wayland socket hidden), which marks its child with ORIVON_RUN_HEADLESS. A driver script that launches
 * Electron without it opens a real window on the desktop, so it is refused here instead.
 * ORIVON_ALLOW_VISIBLE_WINDOW=1 is for a run someone means to watch.
 * @param {Record<string, string | undefined>} env
 * @param {string} [platform]
 * @returns {string | undefined}
 */
export function visibleDesktopRefusal (env, platform = process.platform) {
  if (platform !== 'linux') return undefined
  if (env['ORIVON_RUN_HEADLESS'] !== undefined || env['ORIVON_ALLOW_VISIBLE_WINDOW'] === '1') return undefined
  if (env['WAYLAND_DISPLAY'] === undefined && env['DISPLAY'] === undefined) return undefined
  return 'launchElectron: refusing to open a window on the desktop. Run the command through ' +
    '`node scripts/run/run-headless.mjs <command>` (or an npm script that does), or set ORIVON_ALLOW_VISIBLE_WINDOW=1 ' +
    'for a run you mean to watch.'
}

/**
 * The value of `ORIVON_TEST_INTEGRATION_VALUES` once the test wallet phrase is in it: the JSON object `current` holds (or none), with the entry for the wallet package's name added
 * when it has none of its own and `phrase` is not empty. Anything `current` holds that is not a JSON object is dropped.
 * @param {string | undefined} current
 * @param {string | undefined} phrase
 * @returns {string}
 */
export function withWalletTestValue (current, phrase) {
  let values = {}
  try {
    const parsed = current === undefined || current === '' ? {} : JSON.parse(current)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) values = parsed
  } catch { /* a value that is not JSON holds nothing */ }
  if (phrase !== undefined && phrase.trim() !== '' && !Object.hasOwn(values, 'orivon.wallet')) values = { ...values, 'orivon.wallet': phrase }
  return JSON.stringify(values)
}

/**
 * The value of `ORIVON_TEST_INTEGRATION_VALUES` once the IPFS package's test values are in it: the wait before the IPFS node is asked again (`ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS`) and how long after the node starts its answer about
 * being reached counts (`ORIVON_TEST_IPFS_SETTLE_MS`), the names a spec has always used. The IPFS package's reader and its node's page are the ones that ask the node, so they are handed them under the package name as
 * `{"retryWaitMs": <n>, "settleMs": <n>}` (src/packages/ipfs/integration/test-seam.ts). A spec's own entry for the package is kept; a wait that is not a positive whole number and a settle that is not a whole number
 * of milliseconds, 0 or more, add none. A spec that stands a node in and sets `ORIVON_TEST_IPFS_STARTS=1` has the node's page start it as it starts the real node (`starts`), so what the page does once the node runs
 * (its look at being reached, the kept names put again after a start) happens against the stand-in too.
 * @param {string | undefined} current
 * @param {string | undefined} waitMs
 * @param {string | undefined} [settleMs]
 * @param {string | undefined} [starts]
 * @returns {string | undefined}
 */
export function withIpfsTestValue (current, waitMs, settleMs, starts) {
  const wait = Number(waitMs)
  const settle = Number(settleMs)
  const given = {
    ...(waitMs !== undefined && Number.isSafeInteger(wait) && wait > 0 && { retryWaitMs: wait }),
    ...(settleMs !== undefined && settleMs.trim() !== '' && Number.isSafeInteger(settle) && settle >= 0 && { settleMs: settle }),
    ...(starts === '1' && { starts: true })
  }
  if (Object.keys(given).length === 0) return current
  let values = {}
  try {
    const parsed = current === undefined || current === '' ? {} : JSON.parse(current)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) values = parsed
  } catch { /* a value that is not JSON holds nothing */ }
  return JSON.stringify(Object.hasOwn(values, 'orivon.ipfs') ? values : { ...values, 'orivon.ipfs': JSON.stringify(given) })
}

/**
 * The value of `ORIVON_TEST_ROWS_OFF` a launch gets when its caller gave none: the packages whose rows start off in a run (src/main/preinstalled/rows-off.ts), so no run reaches what
 * they answer with. The Ethereum light client (Helios) goes off whole, as `ORIVON_ETH_LIGHT_CLIENT=on` is what turns it on. The IPFS package goes off in two rows only: its node (the
 * `network-node` declaration `ipfs-node`, src/packages/ipfs/node/declaration.ts) and the row of "Load sites from" that reads through it (the load row `node`, of type `data-gathering`), so no real
 * node starts, no read is asked of one and a fixture address is answered by the rest of the order at once, while the package's reader, its gateways row and the page that reads for a website on a
 * tunnel (a `network-node` that runs no program, `ipfs-tunnel-reads`) stay as the package declares them. That page follows the gateways row, which is on Ask in a fresh profile, so a spec
 * that reads IPFS for a website on a tunnel seeds the gateways row On (`web3.loadOrder`). A spec about the node turns it on with `ORIVON_TEST_REAL_IPFS_NODE=on`; a spec that
 * stands a node in for the verifier host (`ORIVON_TEST_IPFS_NODE`, a URL) has asked for the node row to be read, so it leaves the node on too. Empty when nothing starts off.
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function defaultRowsOff (env) {
  const names = []
  if (env['ORIVON_ETH_LIGHT_CLIENT'] !== 'on') names.push('orivon.helios')
  const standIn = (env['ORIVON_TEST_IPFS_NODE'] ?? '').trim() !== ''
  if (env['ORIVON_TEST_REAL_IPFS_NODE'] !== 'on' && !standIn) names.push('orivon.ipfs/network-node:ipfs-node', 'orivon.ipfs/data-gathering:node')
  return names.join(',')
}

/** The port the IPFS package's node listens on and its page and reader connect to (src/packages/ipfs/node/declaration.ts `NODE_API_PORT`). */
const IPFS_NODE_SERVER = 'localhost:24451'
/** The same for the Swarm package's node (src/packages/swarm/integration/declaration.ts `SWARM_API_PORT`). */
const SWARM_NODE_SERVER = 'localhost:14633'

/**
 * The value of `ORIVON_TEST_INTEGRATION_SERVERS` once a spec's stand-in IPFS node is in it: a spec that stands a node in for the verifier host (`ORIVON_TEST_IPFS_NODE`, a loopback URL) has it
 * answer the IPFS package's node port as well, so the package's page keeps, pins and reads in the same node the browser reads from, and the run has one node. The JSON object `current` holds
 * (or none) keeps its own entry for the port; anything it holds that is not a JSON object is dropped. Undefined when there is no stand-in and nothing to keep.
 * @param {string | undefined} current
 * @param {string | undefined} node
 * @returns {string | undefined}
 */
export const withIpfsNodeStandIn = (current, node) => withStandIn(current, IPFS_NODE_SERVER, node)

/**
 * The same for a spec's stand-in Swarm node (`ORIVON_TEST_SWARM_NODE`, a loopback URL). It listens on the very port the package's node would, as a program outside the browser, and the broker never lets a
 * package's dial to its own port reach one (src/broker/capabilities/package-ports.ts): naming it here is what makes it the node of the run.
 * @param {string | undefined} current
 * @param {string | undefined} node
 * @returns {string | undefined}
 */
export const withSwarmNodeStandIn = (current, node) => withStandIn(current, SWARM_NODE_SERVER, node)

/**
 * The servers of a launch with the stand-in nodes its environment names in them. `ORIVON_TEST_SWARM_NODE` is for this alone and is taken out of `env`: the app reads no such variable.
 * @param {Record<string, string | undefined>} env The environment the launch starts with; changed in place.
 * @returns {string | undefined}
 */
export function takeNodeStandIns (env) {
  const swarm = env['ORIVON_TEST_SWARM_NODE']
  delete env['ORIVON_TEST_SWARM_NODE']
  return withSwarmNodeStandIn(withIpfsNodeStandIn(env['ORIVON_TEST_INTEGRATION_SERVERS'], env['ORIVON_TEST_IPFS_NODE']), swarm)
}

/** @param {string | undefined} current @param {string} server @param {string | undefined} node @returns {string | undefined} */
function withStandIn (current, server, node) {
  let servers = {}
  try {
    const parsed = current === undefined || current === '' ? {} : JSON.parse(current)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) servers = parsed
  } catch { /* a value that is not JSON holds nothing */ }
  const port = loopbackPort(node)
  if (port !== undefined && !Object.hasOwn(servers, server)) servers = { ...servers, [server]: port }
  return Object.keys(servers).length === 0 ? current : JSON.stringify(servers)
}

/** The port of a loopback `http://` URL, or undefined for anything else. @param {string | undefined} url @returns {number | undefined} */
function loopbackPort (url) {
  try {
    const parsed = new URL((url ?? '').trim())
    if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.port === '') return undefined
    return Number(parsed.port)
  } catch {
    return undefined
  }
}

/**
 * The env a spec hands its launch to keep the real IPFS node: a spec that claims something about the node (its page, its port, its row, the path a request takes through it) says so with it,
 * so `defaultRowsOff` leaves the node and the row that reads it on.
 */
export const REAL_IPFS_NODE = Object.freeze({ ORIVON_TEST_REAL_IPFS_NODE: 'on' })

/**
 * The env that leaves a Linux desktop's own table of programs for a scheme empty (the `x-scheme-handler` entries `xdg-mime` reads): all four
 * base directories of the XDG specification point at `dir`, an empty folder. A build the person runs reads that table before it adds a protocol
 * row (`src/main/os/linux-link-handler.ts`), and a row for a scheme another program opens starts idle, waiting to be asked. A run that has no
 * test seam to stand the table in (the smoke runs the ordinary build) would otherwise find a different browser on each machine: on one whose
 * desktop hands `ipfs://` to a program, the Web3 search engine, an `ipfs://` address, is closed. Other systems keep their own table (the
 * hosted runners hold no such program), so nothing is set there.
 * @param {string} dir
 * @param {NodeJS.Platform} [platform]
 * @returns {Record<string, string>}
 */
export function emptyDesktopTables (dir, platform = process.platform) {
  if (platform !== 'linux') return {}
  return { XDG_CONFIG_HOME: dir, XDG_DATA_HOME: dir, XDG_CONFIG_DIRS: dir, XDG_DATA_DIRS: dir }
}
