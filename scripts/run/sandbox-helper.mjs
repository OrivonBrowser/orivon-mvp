/**
 * Says, before a start from source, what lets Chromium's sandbox work on a Linux that refuses it. Chromium needs one of
 * two things: a user namespace of its own, which Ubuntu 23.10 and later refuse a program they do not know, or its helper
 * `chrome-sandbox` owned by root with the setuid bit, which `npm ci` cannot set. With neither it ends before any window
 * opens. An installed package sets the helper itself.
 *
 * It only prints, and never stops the start: `unshare` answers for itself, and a system may allow the browser what it
 * refuses `unshare`.
 *
 *   node scripts/run/sandbox-helper.mjs
 */
import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'

/** Whether the helper at `path` is as Chromium takes it. */
function helperReady (path) {
  try {
    const { uid, mode } = statSync(path)
    return uid === 0 && (mode & 0o7777) === 0o4755
  } catch {
    return false
  }
}

/** Whether this system refuses an ordinary program a user namespace. False when `unshare` is not here to ask. */
function namespacesRefused () {
  const { error, status } = spawnSync('unshare', ['--user', '--map-root-user', 'true'], { stdio: 'ignore', timeout: 5000 })
  return error === undefined && status !== 0
}

const quoted = (path) => /^[\w./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`

/**
 * The words to print, or undefined when the sandbox can start or this is not a case the helper settles.
 * @param {string} helper
 * @param {{ platform?: string, uid?: number, ready?: (path: string) => boolean, refused?: () => boolean }} [seams]
 * @returns {string | undefined}
 */
export function sandboxHint (helper, { platform = process.platform, uid = process.getuid?.(), ready = helperReady, refused = namespacesRefused } = {}) {
  if (platform !== 'linux' || uid === 0 || ready(helper) || !refused()) return undefined
  return [
    '[orivon] This system does not let Chromium start its sandbox by itself. If no window opens, run these two commands and start again',
    '[orivon] (again after each npm ci, which puts the file back as it was):',
    `  sudo chown root:root ${quoted(helper)}`,
    `  sudo chmod 4755 ${quoted(helper)}`
  ].join('\n')
}

/** Prints the hint for this checkout's Electron, if there is one to give. */
export function printSandboxHint () {
  const hint = sandboxHint(join(dirname(createRequire(import.meta.url)('electron')), 'chrome-sandbox'))
  if (hint !== undefined) console.error(hint)
}

if (isInvokedDirectly(import.meta.url)) printSandboxHint()
