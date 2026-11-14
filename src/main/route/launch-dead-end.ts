// What Chromium is pointed at from the first instant, before any session has a proxy of its own: the dead end (`dead-end.ts`), through
// `--proxy-server` with the loopback bypass taken away. A request that no web-request hook sees (the runtime's own, a utility process's `net`,
// a session nobody has set) then reaches nothing until Orivon sets a proxy, instead of leaving by the computer's own setting. The
// requests made with no session are set once at start by `app.setProxy`; the sessions are set by the controller. A start that names a
// proxy of its own keeps it. README.md says what was measured and where.

import type { CommandLine } from 'electron'
import { nodePort } from '../verifier/loopback-port.js'
import { startDeadEnd } from './dead-end.js'
import type { DeadEnd } from './dead-end.js'
import { within } from './within.js'

/** The systems the switch was measured on. Provisional: Windows and macOS are measured by their own run before they are added. */
const MEASURED_ON: readonly string[] = ['linux']
/** The switches by which a start names its own proxy settings; any of them leaves the start as it is. */
const OWN_PROXY_SWITCHES = ['proxy-server', 'no-proxy-server', 'proxy-pac-url', 'proxy-auto-detect', 'proxy-bypass-list']

let launched: Promise<DeadEnd> | undefined

/** Chooses the dead end's port now, listens on it, and sets the switches. Before ready, once. Returns whether it did. */
export function setLaunchDeadEnd (commandLine: Pick<CommandLine, 'hasSwitch' | 'appendSwitch'>, platform: string = process.platform): boolean {
  if (launched !== undefined || !MEASURED_ON.includes(platform) || OWN_PROXY_SWITCHES.some((name) => commandLine.hasSwitch(name))) return false
  const port = nodePort('launch-dead-end')
  launched = startDeadEnd(port)
  // A switch cannot move once the start is ready, so a listener that failed leaves it naming a port nothing holds, and a program that takes that port is sent what Chromium sends there until each session is set. The caller starts a dead end of its own for the sessions.
  launched.catch(() => { console.error('[route] the launch\'s dead end could not listen: the start switch names a port that nothing holds') })
  commandLine.appendSwitch('proxy-server', `http://127.0.0.1:${String(port)}`)
  commandLine.appendSwitch('proxy-bypass-list', '<-loopback>')
  return true
}

/** The dead end the launch started, when it did; a start that bound it late or not at all is answered by the caller starting its own. */
export function launchedDeadEnd (): Promise<DeadEnd> | undefined {
  return launched
}

/** Forgets the launch's dead end. Testing only. */
export function forgetLaunchDeadEnd (): void {
  launched = undefined
}

/** How long a set of the requests made with no session may take, and how often it is tried. */
const SET_MS = 10_000
const SET_TRIES = 3

/** Sets the requests made with no session off the dead end, to `set`'s config. Never rejects: a set that cannot be made leaves them on it, and is said once per try. */
export async function releaseAppRequests (set: () => Promise<void>): Promise<boolean> {
  for (let attempt = 0; attempt < SET_TRIES; attempt += 1) {
    try {
      await within(set(), SET_MS)
      return true
    } catch (error) {
      console.error('[route] could not point the runtime\'s own requests off the dead end:', error instanceof Error ? error.message : 'unexpected error')
    }
  }
  return false
}
