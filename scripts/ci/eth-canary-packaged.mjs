/**
 * Opens a real `.eth` site in a packaged Orivon, from a fresh profile and with the product's own defaults, and passes
 * once the site's own page shows. A release package has the Node inspector off, so this asks Chromium's DevTools port
 * for the list of pages, as scripts/release/smoke-packaged.mjs does; the address is given on the command line, as a link
 * clicked in another program is. The eth canary workflow runs it on the newest published release.
 *
 *   node scripts/run/run-headless.mjs node scripts/ci/eth-canary-packaged.mjs <executable>
 */
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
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

async function attempt (executable, site) {
  const profile = mkdtempSync(join(tmpdir(), 'orivon-eth-canary-'))
  const started = performance.now()
  const { child, output } = launchPackaged(executable, { profile, env: PACKAGED_ENV, args: [`https://${site.name}/`] })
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
    const logFile = join(profile, 'diagnostics', 'logs', 'current.log')
    const log = `${output()}\n${existsSync(logFile) ? readFileSync(logFile, 'utf8') : ''}`
    return {
      ok: false,
      ms: performance.now() - started,
      title: page?.title ?? 'no page',
      words: String(words).replace(/\s+/g, ' ').slice(0, 600),
      log: log.split('\n').filter((line) => /\[verifier\]|\[ipfs-node\]|light client|checkpoint|clock/i.test(line)).slice(-40)
    }
  } finally {
    await stop(child)
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  }
}

if (isInvokedDirectly(import.meta.url)) {
  const executable = process.argv[2]
  if (executable === undefined) {
    console.error('usage: node scripts/ci/eth-canary-packaged.mjs <executable>')
    process.exit(2)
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
