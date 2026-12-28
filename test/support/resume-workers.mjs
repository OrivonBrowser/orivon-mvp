// Playwright's Electron driver asks the browser, for every page and for the browser itself, to hold each new worker until the driver
// has looked at it (`Target.setAutoAttach` with `waitForDebuggerOnStart`), and then tells each worker to run. A service worker that
// the driver does not set running stays parked before it loads its script, and a tab whose navigation the worker answers waits for
// it for as long as the browser runs: the loading screen shows "Page in progress", the tab has no address, and nothing in the
// product is stuck. A browser that no driver attaches to never holds a worker (`undriven-shell.ts` starts one to show it). Why the
// driver's own resume does not always reach a worker is not settled here (its page sessions detach from a service worker without
// telling it to run, which is the candidate); this file does not depend on it.
//
// This file is a second client of the same browser that sets such a worker running. It watches the browser's own debugging
// endpoint (the port the browser wrote into its profile), attaches to each service worker of a site as it appears, tells it to run,
// and lets it go once the worker has parsed its script, which only a worker that is past the pause does. Until the script is parsed
// or a bound has passed it tells the worker again, so a resume that came before the worker waited is not lost.
//
// A spec asks for the watcher with `resumeWorkers: true` on the launch (`launchElectron`, or `launchPhase` of the app-update specs),
// and a launch that does not ask has none. A spec whose site has a service worker that answers its pages needs it under the driver:
// `web3/e2e-eth-installed-worker-start.test.ts` and `web3/e2e-eth-app-update-worker.test.ts` ask on every driven launch they make.
// `closeElectron` stops a launch's watcher, and `workerWatchNotes(app)` says what it did; nothing else needs to call this file.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocket } from 'ws'

/** How long, after the worker appears, the watcher goes on telling it to run before it says the script never came. */
const GIVE_UP_MS = 30_000
/** The pause between two resumes of one worker. */
const RESUME_EVERY_MS = 250
/** The script of a worker that a site registered: the only kind that answers a tab's navigation, so the only kind the watcher touches. */
const SITE_SCRIPT = /^https?:\/\//
/** The most notes a watcher keeps. */
const MAX_NOTES = 200
/** How long the browser has to answer one command. */
const ANSWER_MS = 10_000

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * @typedef {object} WorkerWatcher
 * @property {string[]} notes What the watcher did, one line each, with the seconds since it began.
 * @property {() => Promise<void>} stop Closes the connection; the watcher does nothing after it.
 */

/**
 * @param {string} userDataDir The profile the browser runs on: where it lists its debugging port.
 * @param {number} waitMs
 * @returns {Promise<string | undefined>} The browser endpoint's address, or undefined when the profile lists none within `waitMs`.
 */
async function endpointOf (userDataDir, waitMs) {
  const file = join(userDataDir, 'DevToolsActivePort')
  const deadline = Date.now() + waitMs
  while (!existsSync(file)) {
    if (Date.now() >= deadline) return undefined
    await delay(25)
  }
  const [port, path] = readFileSync(file, 'utf8').trim().split('\n')
  return port === undefined || path === undefined ? undefined : `ws://127.0.0.1:${port}${path}`
}

/**
 * Starts watching the browser that runs on `userDataDir`. Never throws: a browser that lists no debugging port, or that does not
 * accept the connection, leaves a note and a watcher that does nothing.
 *
 * @param {string} userDataDir
 * @param {{ everyMs?: number, waitMs?: number, giveUpMs?: number }} [options]
 * @returns {Promise<WorkerWatcher>}
 */
export async function watchWorkerPauses (userDataDir, { everyMs = RESUME_EVERY_MS, waitMs = 3_000, giveUpMs = GIVE_UP_MS } = {}) {
  /** @type {string[]} */
  const notes = []
  const began = Date.now()
  const say = (/** @type {string} */ text) => { if (notes.length < MAX_NOTES) notes.push(`+${((Date.now() - began) / 1000).toFixed(2)}s ${text}`) }
  const idle = { notes, stop: async () => {} }
  const endpoint = await endpointOf(userDataDir, waitMs)
  if (endpoint === undefined) {
    say('no debugging port listed in the profile: service workers are not watched')
    return idle
  }
  /** @type {WebSocket} */
  let socket
  try {
    socket = new WebSocket(endpoint)
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
  } catch (error) {
    say(`no connection to the browser's debugging endpoint: ${String(error)}`)
    return idle
  }
  let stopped = false
  let next = 0
  /** @type {Map<number, (message: object) => void>} */
  const answers = new Map()
  /** @type {Map<string, { parsed: boolean, gone: boolean, wake: () => void }>} */
  const sessions = new Map()
  socket.on('error', () => {})
  socket.on('close', () => {
    stopped = true
    for (const answer of answers.values()) answer({ error: { message: 'the connection closed' } })
    for (const session of sessions.values()) { session.gone = true; session.wake() }
  })

  /** Sends one command; the answer, or an error when the browser says none within `ANSWER_MS` or the connection is gone. */
  const send = async (/** @type {string} */ method, /** @type {object} */ params = {}, /** @type {string | undefined} */ sessionId = undefined) => await new Promise((resolve) => {
    if (socket.readyState !== WebSocket.OPEN) { resolve({ error: { message: 'the connection is closed' } }); return }
    next += 1
    const id = next
    const timer = setTimeout(() => { answers.delete(id); resolve({ error: { message: `no answer in ${String(ANSWER_MS / 1000)} s` } }) }, ANSWER_MS)
    answers.set(id, (message) => { clearTimeout(timer); answers.delete(id); resolve(message) })
    socket.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }))
  })

  /** One worker: told to run until it has parsed its script. */
  const follow = async (/** @type {{ sessionId: string, targetInfo: { type: string, url: string } }} */ { sessionId, targetInfo }) => {
    if (targetInfo.type !== 'service_worker' || !SITE_SCRIPT.test(targetInfo.url)) {
      await send('Target.detachFromTarget', { sessionId })
      return
    }
    /** @type {{ parsed: boolean, gone: boolean, wake: () => void }} */
    const session = { parsed: false, gone: false, wake: () => {} }
    sessions.set(sessionId, session)
    const appeared = Date.now()
    say(`service worker ${targetInfo.url} appeared`)
    // Not awaited: a worker that is parked answers commands, but the first resume must not wait for this one. The browser lists
    // the scripts the worker already parsed when the debugger is enabled, so a worker that was set running before it is not missed.
    void send('Debugger.enable', {}, sessionId)
    let resumes = 0
    while (!session.parsed && !session.gone && !stopped && Date.now() - appeared < giveUpMs) {
      resumes += 1
      await send('Runtime.runIfWaitingForDebugger', {}, sessionId)
      if (session.parsed || session.gone || stopped) break
      await new Promise((resolve) => { session.wake = () => { resolve(undefined) }; setTimeout(resolve, everyMs) })
    }
    const seconds = ((Date.now() - appeared) / 1000).toFixed(2)
    say(session.parsed
      ? `service worker ${targetInfo.url} parsed its script ${seconds} s after it appeared, after ${String(resumes)} resume(s)`
      : `service worker ${targetInfo.url} never parsed its script (${session.gone ? 'it went away' : stopped ? 'the watcher stopped' : 'the bound passed'} after ${seconds} s and ${String(resumes)} resume(s))`)
    sessions.delete(sessionId)
    if (!stopped) await send('Target.detachFromTarget', { sessionId })
  }

  socket.on('message', (data) => {
    /** @type {{ id?: number, method?: string, sessionId?: string, params?: any }} */
    let message
    try { message = JSON.parse(String(data)) } catch { return }
    if (message.id !== undefined) {
      answers.get(message.id)?.(message)
    } else if (message.method === 'Target.attachedToTarget') {
      follow(message.params).catch((error) => { say(`could not follow a worker: ${String(error)}`) })
    } else if (message.method === 'Debugger.scriptParsed' && message.sessionId !== undefined) {
      const session = sessions.get(message.sessionId)
      if (session !== undefined) { session.parsed = true; session.wake() }
    } else if (message.method === 'Target.detachedFromTarget') {
      const session = sessions.get(message.params?.sessionId)
      if (session !== undefined) { session.gone = true; session.wake() }
    }
  })

  const asked = await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'service_worker' }, { exclude: true }] })
  if ('error' in asked) say(`the browser refused to attach: ${JSON.stringify(asked.error)}`)
  else say('watching service workers')
  return {
    notes,
    stop: async () => {
      stopped = true
      if (socket.readyState !== WebSocket.OPEN) return
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 500)
        socket.once('close', () => { clearTimeout(timer); resolve(undefined) })
        socket.close()
      })
    }
  }
}

/** The watcher of each launch, so `closeElectron` can stop it and a spec can read what it did. */
const WATCHERS = new WeakMap()

/**
 * Starts the watcher of `app`, which runs on `userDataDir`. Called by `launchElectron` for a launch that asks for it (`resumeWorkers`), once the driver is connected.
 *
 * @param {object} app
 * @param {string} userDataDir
 */
export async function watchWorkersOf (app, userDataDir) {
  WATCHERS.set(app, await watchWorkerPauses(userDataDir))
}

/** What the watcher of `app` did: one line each, empty for an app with none. @param {object} app @returns {string[]} */
export const workerWatchNotes = (app) => WATCHERS.get(app)?.notes ?? []

/** Stops the watcher of `app`. Never throws. @param {object} app */
export async function stopWatchingWorkersOf (app) {
  try { await WATCHERS.get(app)?.stop() } catch { /* the browser is going away */ }
}
