// Unit coverage for resume-workers.mjs against a fake browser endpoint: a WebSocket server that speaks the few DevTools commands the
// watcher uses and plays a service worker that waits for a debugger until it is told to run. No Electron, no window.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { watchWorkerPauses } from './resume-workers.mjs'

interface Command { readonly id: number, readonly method: string, readonly params?: Record<string, unknown>, readonly sessionId?: string }

interface FakeBrowser {
  readonly dir: string
  readonly received: Command[]
  /** The next `n` resumes are lost, as a resume that reaches a worker before its pause is in place is. */
  loseResumes: (n: number) => void
  /** Tells the watcher a target came up, as the browser does for every target the watcher asked to be attached to. */
  attach: (type: string, sessionId: string, url?: string) => void
  closed: () => boolean
  stop: () => Promise<void>
}

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function fakeBrowser (options: { writePort?: boolean } = {}): Promise<FakeBrowser> {
  const dir = await mkdtemp(join(tmpdir(), 'resume-workers-test-'))
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise<void>((resolve) => { server.once('listening', resolve) })
  const port = (server.address() as { port: number }).port
  if (options.writePort !== false) await writeFile(join(dir, 'DevToolsActivePort'), `${String(port)}\n/devtools/browser/fake\n`)
  const received: Command[] = []
  let lost = 0
  let isClosed = false
  let socket: WebSocket | undefined
  const send = (message: object): void => { socket?.send(JSON.stringify(message)) }
  server.on('connection', (connection) => {
    socket = connection
    connection.on('close', () => { isClosed = true })
    connection.on('message', (data) => {
      const command = JSON.parse(String(data)) as Command
      received.push(command)
      send({ id: command.id, result: {}, ...(command.sessionId === undefined ? {} : { sessionId: command.sessionId }) })
      if (command.method === 'Runtime.runIfWaitingForDebugger' && command.sessionId !== undefined) {
        if (lost > 0) lost -= 1
        else send({ method: 'Debugger.scriptParsed', params: { url: 'https://app.eth/sw.js' }, sessionId: command.sessionId })
      }
    })
  })
  const browser: FakeBrowser = {
    dir,
    received,
    loseResumes: (n) => { lost = n },
    attach: (type, sessionId, url = 'https://app.eth/sw.js') => {
      send({ method: 'Target.attachedToTarget', params: { sessionId, waitingForDebugger: false, targetInfo: { targetId: `target-${sessionId}`, type, url, attached: true } } })
    },
    closed: () => isClosed,
    stop: async () => {
      for (const client of server.clients) client.terminate()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      await rm(dir, { recursive: true, force: true })
    }
  }
  cleanups.push(browser.stop)
  return browser
}

const resumesOf = (browser: FakeBrowser, sessionId: string): Command[] => browser.received.filter((command) => command.method === 'Runtime.runIfWaitingForDebugger' && command.sessionId === sessionId)
const detachesOf = (browser: FakeBrowser, sessionId: string): Command[] => browser.received.filter((command) => command.method === 'Target.detachFromTarget' && command.params?.['sessionId'] === sessionId)

/** Polls `read` until it holds: a state of the fake browser, never a pause. */
async function until (read: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!read()) {
    if (Date.now() > deadline) throw new Error('the state never came')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('watchWorkerPauses', () => {
  it('asks the browser for service workers only, and does not make them wait for it', async () => {
    const browser = await fakeBrowser()
    const watcher = await watchWorkerPauses(browser.dir, { everyMs: 10 })
    cleanups.push(watcher.stop)
    await until(() => browser.received.some((command) => command.method === 'Target.setAutoAttach'))
    const ask = browser.received.find((command) => command.method === 'Target.setAutoAttach')
    expect(ask?.params).toMatchObject({ autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'service_worker' }, { exclude: true }] })
  })

  it('tells a service worker to run and lets it go once its script was parsed', async () => {
    const browser = await fakeBrowser()
    const watcher = await watchWorkerPauses(browser.dir, { everyMs: 10 })
    cleanups.push(watcher.stop)
    await until(() => browser.received.some((command) => command.method === 'Target.setAutoAttach'))
    browser.attach('service_worker', 'worker-1')
    await until(() => detachesOf(browser, 'worker-1').length === 1)
    expect(resumesOf(browser, 'worker-1')).toHaveLength(1)
    expect(browser.received.some((command) => command.method === 'Debugger.enable' && command.sessionId === 'worker-1')).toBe(true)
    expect(watcher.notes.join('\n')).toContain('https://app.eth/sw.js')
  })

  it('tells it again while its script has not been parsed', async () => {
    const browser = await fakeBrowser()
    browser.loseResumes(3)
    const watcher = await watchWorkerPauses(browser.dir, { everyMs: 10 })
    cleanups.push(watcher.stop)
    await until(() => browser.received.some((command) => command.method === 'Target.setAutoAttach'))
    browser.attach('service_worker', 'worker-1')
    await until(() => detachesOf(browser, 'worker-1').length === 1)
    expect(resumesOf(browser, 'worker-1')).toHaveLength(4)
  })

  it('leaves a target that is not a service worker alone, and does not keep its session', async () => {
    const browser = await fakeBrowser()
    const watcher = await watchWorkerPauses(browser.dir, { everyMs: 10 })
    cleanups.push(watcher.stop)
    await until(() => browser.received.some((command) => command.method === 'Target.setAutoAttach'))
    browser.attach('page', 'page-1', 'https://app.eth/')
    await until(() => detachesOf(browser, 'page-1').length === 1)
    expect(resumesOf(browser, 'page-1')).toHaveLength(0)
  })

  it('leaves the service worker of an extension alone: only the workers of http and https sites answer a tab\'s navigation', async () => {
    const browser = await fakeBrowser()
    const watcher = await watchWorkerPauses(browser.dir, { everyMs: 10 })
    cleanups.push(watcher.stop)
    await until(() => browser.received.some((command) => command.method === 'Target.setAutoAttach'))
    browser.attach('service_worker', 'worker-1', 'chrome-extension://abcdefghijklmnop/background.js')
    await until(() => detachesOf(browser, 'worker-1').length === 1)
    expect(resumesOf(browser, 'worker-1')).toHaveLength(0)
    expect(browser.received.some((command) => command.method === 'Debugger.enable' && command.sessionId === 'worker-1')).toBe(false)
  })

  it('gives up on a worker whose script is never parsed, after the bound it was given', async () => {
    const browser = await fakeBrowser()
    browser.loseResumes(1_000)
    const watcher = await watchWorkerPauses(browser.dir, { everyMs: 10, giveUpMs: 100 })
    cleanups.push(watcher.stop)
    await until(() => browser.received.some((command) => command.method === 'Target.setAutoAttach'))
    browser.attach('service_worker', 'worker-1')
    await until(() => detachesOf(browser, 'worker-1').length === 1)
    expect(watcher.notes.join('\n')).toContain('never parsed')
  })

  it('is no error when the browser lists no debugging port: it says so and does nothing', async () => {
    const browser = await fakeBrowser({ writePort: false })
    const watcher = await watchWorkerPauses(browser.dir, { everyMs: 10, waitMs: 50 })
    expect(watcher.notes.join('\n')).toContain('no debugging port')
    await watcher.stop()
    expect(browser.received).toHaveLength(0)
  })

  it('closes its connection when it is stopped', async () => {
    const browser = await fakeBrowser()
    const watcher = await watchWorkerPauses(browser.dir, { everyMs: 10 })
    await until(() => browser.received.some((command) => command.method === 'Target.setAutoAttach'))
    await watcher.stop()
    await until(() => browser.closed())
  })
})
