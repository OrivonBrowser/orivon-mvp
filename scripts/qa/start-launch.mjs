/**
 * One launch of the bare app (bare-app/) or of a build of Orivon, timed up to the moment each says its start is over.
 * Used by the start-up probe (first-start-probe.mjs) and the start-up budget's end-to-end spec.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchPackaged } from '../release/smoke-packaged.mjs'
import { quit } from './quit-app.mjs'

/** The folder of the bare app, run by an Electron executable as `<electron> <this folder>`. */
export const BARE_APP = join(import.meta.dirname, 'bare-app')
/** How long a bare start is given to show its window. */
const BARE_TIMEOUT_MS = 60_000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const exited = (child) => child.exitCode !== null || child.signalCode !== null

/**
 * The first `[orivon][startup] {json}` line of the app's output or log file that holds a JSON object, parsed; undefined
 * when there is none yet. A log file's line has `<ISO time> <LEVEL> ` in front.
 */
export function parseStartupRecord (output) {
  for (const line of output.split('\n')) {
    const found = /^(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z [A-Z]+ )?\[orivon\]\[startup\] (\{.*\})\s*$/.exec(line.replace(/\r$/, ''))
    if (found === null) continue
    try {
      const record = JSON.parse(found[1])
      if (record !== null && typeof record === 'object' && !Array.isArray(record)) return record
    } catch {}
  }
  return undefined
}

/** The text of the profile's current log file, or an empty string while it has none. The app writes it within 250 ms of a line. */
export function readProfileLog (profile) {
  try { return readFileSync(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8') } catch { return '' }
}

/** Resolves with the app's own record once it has printed or logged one, or null after `waitMs` or once the app has gone. */
export async function waitForRecord (child, output, profile, waitMs) {
  for (const deadline = Date.now() + waitMs; ; await sleep(50)) {
    const record = parseStartupRecord(`${output()}\n${readProfileLog(profile)}`)
    if (record !== undefined) return record
    if (Date.now() >= deadline || exited(child)) return null
  }
}

/**
 * One launch of a build of Orivon on `profile`, up to its start-up record (null when none came), then asked to quit.
 * @param {string} executable
 * @param {{ profile: string, env?: Record<string, string>, args?: string[], waitMs?: number }} options
 */
export async function launchForRecord (executable, { profile, env, args = [], waitMs = 90_000 }) {
  const { child, output } = launchPackaged(executable, { profile, env, args })
  const record = await waitForRecord(child, output, profile, waitMs)
  await quit(child)
  return { record, output: output() }
}

/**
 * What the bare app's line says, against the moment it was spawned: `windowShownMs` from the spawn to the window shown,
 * and `skewMs`, how much earlier than the spawn the system says the process was created. Linux keeps its boot time in
 * whole seconds, so every creation time of one boot is early by the same part of a second; Orivon's record counts from
 * it too, and the judge takes that part off.
 */
export function parseBareLine (output, spawnedAt) {
  const found = /^\[orivon\]\[bare\] (\{.*\})\s*$/m.exec(output)
  if (found === null) return undefined
  const { createdAt, shownAt } = JSON.parse(found[1])
  return { windowShownMs: shownAt - spawnedAt, skewMs: typeof createdAt === 'number' ? Math.round(spawnedAt - createdAt) : 0 }
}

/**
 * One launch of the bare app: its times, or the reason it gave none.
 * @param {string} electron
 * @param {{ env?: Record<string, string>, args?: string[] }} [options]
 * @returns {Promise<{ windowShownMs?: number, skewMs?: number, error?: string }>}
 */
export async function launchBare (electron, { env = {}, args = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'orivon-bare-'))
  const childEnv = { ...process.env, ...env }
  delete childEnv.ELECTRON_RUN_AS_NODE
  const spawnedAt = Date.now()
  const child = spawn(electron, [BARE_APP, `--user-data-dir=${profile}`, '--alsa-output-device=null', ...args], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
  let log = ''
  child.stdout.on('data', (chunk) => { log += chunk })
  child.stderr.on('data', (chunk) => { log += chunk })
  child.on('error', (error) => { log += `\n${error.message}` })
  try {
    for (const deadline = spawnedAt + BARE_TIMEOUT_MS; ; await sleep(25)) {
      const times = parseBareLine(log, spawnedAt)
      if (times !== undefined) return times
      if (Date.now() >= deadline || exited(child) || child.pid === undefined) return { error: `the bare app showed no window: ${log.split('\n').slice(-10).join('\n')}` }
    }
  } finally {
    await quit(child)
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  }
}
