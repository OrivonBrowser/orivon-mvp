// The real Swarm node starts, offline: it runs in the hidden page of the Swarm package the app pre-installs, from the files this checkout pins, and its API answers on the loopback
// port the package's declaration lists once something connects to it. That needs no peer and no network, so it holds on every operating system the app runs on. Skipped when the
// node's files were not fetched into resources/ (scripts/build/fetch-local-nodes.mjs). Needs `npm run build:e2e`.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { SWARM_API_PORT } from '../integration/declaration.js'
import type { ElectronApplication } from 'playwright'

const ANSWERS_BY_MS = 90_000

const fetched = (): boolean => existsSync(resolve('resources', 'swarm-node', 'swarm-node.json')) && existsSync(resolve('resources', 'swarm-node', 'swarm-node.js'))

/** The node's API answering a peers read, or why it did not within `byMs`: the page holds the port from its own start and runs the node at the first connection. */
async function answers (port: number, byMs: number): Promise<{ ok: boolean, ms: number, last: string }> {
  const started = Date.now()
  let last = 'no connection yet'
  while (Date.now() - started < byMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/peers`, { signal: AbortSignal.timeout(5_000) })
      if (response.ok) return { ok: true, ms: Date.now() - started, last: String(response.status) }
      last = `status ${String(response.status)}`
    } catch (error) {
      last = String(error)
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 500))
  }
  return { ok: false, ms: Date.now() - started, last }
}

describe('the Swarm node, offline', () => {
  let app: ElectronApplication | undefined

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it.skipIf(!fetched())('starts in the package\'s page, and its API answers on the port the declaration lists', async () => {
    app = await launchElectron({ chrome: false })
    const run = await answers(SWARM_API_PORT, ANSWERS_BY_MS)
    console.log(`[swarm-node start] ${JSON.stringify(run)}`)
    expect(run.ok, run.last).toBe(true)
  }, ANSWERS_BY_MS + 60_000)
})
