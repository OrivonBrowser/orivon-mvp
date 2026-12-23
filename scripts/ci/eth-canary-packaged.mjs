/**
 * Opens a real `.eth` site in a packaged Orivon, from a fresh profile and with the product's own defaults, and passes
 * once the site's own page shows. A release package has the Node inspector off, so this asks Chromium's DevTools port
 * for the list of pages, as scripts/release/smoke-packaged.mjs does; the address is given on the command line, as a link
 * clicked in another program is. The eth canary workflow runs it on the newest published release.
 *
 *   node scripts/run/run-headless.mjs node scripts/ci/eth-canary-packaged.mjs <executable>
 *
 * With ORIVON_ETH_LIVE_OUT set it is one row of eth-canary.mjs `--package`: every site, `result.json` in the shape the
 * live spec writes, the profile under ORIVON_ETH_LIVE_PROFILE_PARENT, or, with ORIVON_ETH_LIVE_DEFAULT_PROFILE=1, the
 * app's own profile, which stays for the next run (an update installed over an older release keeps it).
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { QUIET_ENV, devToolsPort, evaluate, launchPackaged, stop } from '../release/smoke-packaged.mjs'
import { SITES } from './eth-canary-sites.mjs'

const WATCH_MS = 180_000
const ATTEMPTS = 2
const POLL_MS = 1000
/** No count of this run and no welcome screen; everything on the way to a `.eth` page is left as shipped. */
export const PACKAGED_ENV = { ...QUIET_ENV, ORIVON_INTRO: 'off', ORIVON_TELEMETRY: 'off', ORIVON_UPDATE_CHECK: 'off' }

/** The page of `name` among DevTools targets. */
export function siteTarget (targets, name) {
  return targets.find((target) => {
    try { return target.type === 'page' && new URL(target.url).hostname === name } catch { return false }
  })
}

/**
 * What a program of a person whose name holds `parent`'s letters is told its folders are. On macOS only the temporary
 * folder moves: the keychain is found under HOME, and one without it asks a question nobody sees and loads no page.
 */
export function profileEnv (parent, platform = process.platform) {
  const home = join(parent, 'home')
  const roaming = join(home, 'AppData', 'Roaming')
  const local = join(home, 'AppData', 'Local')
  const temp = join(local, 'Temp')
  if (platform === 'darwin') return { TMPDIR: temp }
  return { HOME: home, USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: local, TEMP: temp, TMP: temp, TMPDIR: temp, XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache') }
}

async function attempt (executable, site, { parent, ownProfile = false } = {}) {
  let env = PACKAGED_ENV
  if (parent !== undefined) {
    const folders = profileEnv(parent)
    for (const folder of Object.values(folders)) mkdirSync(folder, { recursive: true })
    env = { ...PACKAGED_ENV, ...folders }
  }
  const profile = ownProfile ? undefined : mkdtempSync(join(parent ?? tmpdir(), 'orivon-eth-canary-'))
  const started = performance.now()
  const { child, output } = launchPackaged(executable, { profile, env, args: [`https://${site.name}/`] })
  let page
  try {
    while (performance.now() - started < WATCH_MS && child.exitCode === null) {
      const port = devToolsPort(output())
      if (port !== undefined) {
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => [])
        page = siteTarget(targets, site.name) ?? page
        if (page !== undefined && site.title.test(page.title)) return { ok: true, ms: performance.now() - started }
      }
      await new Promise((done) => setTimeout(done, POLL_MS))
    }
    const words = page?.webSocketDebuggerUrl === undefined ? '' : await evaluate(page.webSocketDebuggerUrl, 'document.body?.innerText ?? ""').catch(() => '')
    const logFile = profile === undefined ? undefined : join(profile, 'diagnostics', 'logs', 'current.log')
    const log = `${output()}\n${logFile !== undefined && existsSync(logFile) ? readFileSync(logFile, 'utf8') : ''}`
    return {
      ok: false,
      ms: performance.now() - started,
      title: page?.title ?? 'no page',
      words: String(words).replace(/\s+/g, ' ').slice(0, 600),
      log: log.split('\n').filter((line) => /\[verifier\]|\[ipfs-node\]|light client|checkpoint|clock/i.test(line)).slice(-40)
    }
  } finally {
    await stop(child)
    if (profile !== undefined) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  }
}

/** Every site, a second try for one that did not show, as the live spec's `result.json` records them. */
export async function openSites (sites, open, attempts = ATTEMPTS) {
  const results = []
  for (const site of sites) {
    const tried = []
    while (tried.length < attempts && tried.at(-1)?.ok !== true) tried.push(await open(site))
    results.push({ name: site.name, attempts: tried })
    console.log(`[eth-canary-packaged] ${site.name}: ${JSON.stringify(tried)}`)
  }
  return results
}

if (isInvokedDirectly(import.meta.url)) {
  const executable = process.argv[2]
  if (executable === undefined) {
    console.error('usage: node scripts/ci/eth-canary-packaged.mjs <executable>')
    process.exit(2)
  }
  const out = process.env.ORIVON_ETH_LIVE_OUT
  if (out !== undefined) {
    const where = { parent: process.env.ORIVON_ETH_LIVE_PROFILE_PARENT, ownProfile: process.env.ORIVON_ETH_LIVE_DEFAULT_PROFILE === '1' }
    const sites = await openSites(SITES, (site) => attempt(executable, site, where))
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'result.json'), JSON.stringify({ sites }, null, 2))
    process.exit(sites.every((site) => site.attempts.at(-1).ok) ? 0 : 1)
  }
  const site = SITES[0]
  let result
  let tries = 0
  while (tries < ATTEMPTS && result?.ok !== true) {
    tries++
    result = await attempt(executable, site)
    console.log(`[eth-canary-packaged] ${site.name} try ${tries}: ${JSON.stringify(result)}`)
  }
  const line = result.ok
    ? `Release package on ${process.platform}: ${site.name} opened in ${(result.ms / 1000).toFixed(1)} s (try ${tries})`
    : `Release package on ${process.platform}: ${site.name} FAILED after ${tries} tries: ${result.title}. ${result.words}`
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
  process.exit(result.ok ? 0 : 1)
}
