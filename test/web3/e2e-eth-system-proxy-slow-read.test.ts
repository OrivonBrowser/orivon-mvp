// A computer too busy to answer for its proxy settings in time: a read that is only slow is made again with longer and a .eth
// name asked for meanwhile waits for it, then opens; where reads fail, the name is refused with the sheet and loads by itself in
// the same tab once a read works. The proxy is never asked about the name either way. The settings program the reader starts is
// held back by a `gsettings` of the test's own, ahead of the real one in PATH.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-system-proxy-slow-read.test.ts
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { activeTabInfo, waitFor } from '../support/smoke-helpers.mjs'
import { CANCELLED, gnomeProxy, launchShellOn, refusalLines, report, startLoggingProxy, UNSURE_SHEET, verifierNames, visitReporting } from './system-proxy-support.js'
import type { LoggingProxy, Running } from './system-proxy-support.js'

const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>verified fixture</title><body>verified</body>' }
const LINUX = process.platform === 'linux'
const SETUP_TIMEOUT_MS = 240_000
/** Past the first read's limit, within the second's. */
const SLOW_SECONDS = 5

let scratch = ''
let gateway: Awaited<ReturnType<typeof startFixtureGateway>>

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-system-proxy-slow-'))
  gateway = await startFixtureGateway({ site: SITE })
})

afterAll(async () => {
  await gateway.close()
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A `gsettings` ahead of the computer's, which runs `before` and then the real one. */
function heldBackGsettings (before: string): { dir: string, path: string } {
  const real = execFileSync('sh', ['-c', 'command -v gsettings'], { encoding: 'utf8' }).trim()
  const dir = mkdtempSync(join(scratch, 'programs-'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'gsettings'), `#!/bin/sh\n${before}\nexec '${real}' "$@"\n`)
  chmodSync(join(dir, 'gsettings'), 0o755)
  return { dir, path: `${dir}${delimiter}${process.env['PATH'] ?? ''}` }
}

async function launch (proxy: LoggingProxy, path: string): Promise<Running> {
  const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
  return await launchShellOn(gateway, { ...desktop.env, PATH: path })
}

describe.skipIf(!LINUX)('a computer whose proxy settings are slow to be read', () => {
  let proxy: LoggingProxy
  let running: Running

  beforeAll(async () => {
    proxy = await startLoggingProxy()
    // Killed with the program that waits, so nothing keeps its output open.
    running = await launch(proxy, heldBackGsettings(`sleep ${String(SLOW_SECONDS)} >/dev/null 2>&1 & wait $!`).path)
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('holds a .eth name until the settings are told and then opens it, refusing nothing', async () => {
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture', 60_000)
    report('gnome proxy, settings slow', { eth, refusals: refusalLines(running.app) })
    expect(eth.result, JSON.stringify(eth)).toBe('page')
    expect(refusalLines(running.app)).toEqual([])
    expect(verifierNames(proxy.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)
})

describe.skipIf(!LINUX)('a computer whose proxy settings cannot be read for a while', () => {
  let proxy: LoggingProxy
  let running: Running
  let failing = ''

  beforeAll(async () => {
    proxy = await startLoggingProxy()
    failing = join(scratch, 'gsettings-fails')
    writeFileSync(failing, '')
    running = await launch(proxy, heldBackGsettings(`[ -e '${failing}' ] && exit 2`).path)
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('refuses a .eth name with the sheet, then loads it in the same tab by itself once a read works', async () => {
    const { app, chrome } = running
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture', 60_000)
    expect(eth).toMatchObject({ result: 'error', error: CANCELLED, sheet: UNSURE_SHEET })
    expect(existsSync(failing)).toBe(true)
    rmSync(failing)
    const opened = await waitFor(async () => (await activeTabInfo(chrome)).title === 'verified fixture', 60_000)
    report('gnome proxy, settings unreadable for a while', { eth, opened, refusals: refusalLines(app) })
    expect(opened, 'the page opens with no action of the person\'s').toBe(true)
    expect(verifierNames(proxy.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)
})
