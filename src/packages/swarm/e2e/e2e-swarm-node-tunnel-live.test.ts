// The real Swarm node with the whole browser and the nodes on a SOCKS5 tunnel that carries TCP only, beside the same browser with no tunnel: live and opt-in
// (ORIVON_SWARM_NODE_LIVE=1; CI never sets it). The tunnel is the SOCKS5 fixture, reaching the real network and turning UDP ASSOCIATE away. A first start of the node
// finds its bootnodes with DNS over UDP, which the tunnel cannot carry, so a node that has peers got those lookups some other way. ORIVON_SWARM_LIVE_OUT names a folder
// for what a run saw: each process's lines, the tunnel's requests and a picture of each opened page. ORIVON_SWARM_LIVE_MODES, _SITES and _TIMES narrow a run.
//
//   ORIVON_SWARM_NODE_LIVE=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-node-tunnel-live.test.ts
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { delay } from '../../../../test/support/smoke-helpers.mjs'
import { seedTunnel } from '../../../../test/web3/local-node-route-support.js'
import { launchOnNetwork, nodeAnswers, peersOf } from './swarm-node-page.test-helpers.js'

const LIVE = process.env['ORIVON_SWARM_NODE_LIVE'] === '1'
const OUT = process.env['ORIVON_SWARM_LIVE_OUT'] ?? resolve('qa-artifacts', 'swarm-tunnel-live')
const listOf = (name: string, all: string): string[] => (process.env[name] ?? all).split(',').filter((one) => one !== '')
const MODES = listOf('ORIVON_SWARM_LIVE_MODES', 'direct,tunnel')
const SITES = listOf('ORIVON_SWARM_LIVE_SITES', 'swarm.eth,docs.swarm.eth')
const TIMES = Number(process.env['ORIVON_SWARM_LIVE_TIMES'] ?? '3')
const PEERS_FOR_MS = 60_000
const OPEN_BY_MS = 180_000

interface Run { readonly app: ElectronApplication, readonly chrome: Page, readonly socks: Socks5Fixture | undefined, readonly log: (line: string) => void }

describe.skipIf(!LIVE)('the Swarm node through a tunnel that carries TCP only, live', () => {
  let current: Run | undefined

  async function launch (mode: string, label: string): Promise<Run> {
    mkdirSync(OUT, { recursive: true })
    const file = join(OUT, `${label}.log`)
    writeFileSync(file, '')
    const started = Date.now()
    const log = (line: string): void => { appendFileSync(file, `${String(Date.now() - started)} ${line}\n`) }
    const socks = mode === 'tunnel' ? await startSocks5Fixture({ preferAuth: true, reachNames: true, noUdp: true }) : undefined
    const { app, chrome } = await launchOnNetwork({
      env: { ORIVON_ETH_LIGHT_CLIENT: 'on' },
      seedProfile: async (userDataDir) => { if (socks !== undefined) seedTunnel(userDataDir, socks.port, { nodes: true }) }
    })
    for (const stream of [app.process().stdout, app.process().stderr]) stream?.on('data', (chunk: Buffer) => { log(`[main] ${String(chunk).trim()}`) })
    app.on('console', (message) => { log(`[main-console] ${message.text()}`) })
    app.context().on('console', (message) => { log(`[page ${message.page()?.url() ?? message.worker()?.url() ?? ''}] ${message.text()}`) })
    await app.evaluate(({ app: electronApp, webContents }) => {
      const hear = (contents: Electron.WebContents): void => { contents.on('console-message', (event) => { console.log(`[contents ${contents.getURL()}] ${event.message}`) }) }
      for (const contents of webContents.getAllWebContents()) hear(contents)
      electronApp.on('web-contents-created', (_event, contents) => { hear(contents) })
    })
    current = { app, chrome, socks, log }
    return current
  }

  afterEach(async () => {
    if (current !== undefined) {
      const { app, socks, log } = current
      if (socks !== undefined) {
        log(`[socks] udp associations turned away: ${String(socks.refusedAssociates())}`)
        for (const request of socks.requests) log(`[socks] ${request.command} ${request.destination}:${String(request.port)}`)
      }
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
      await socks?.close()
    }
    current = undefined
  })

  afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

  describe.each(MODES)('%s', (mode) => {
    it.runIf(SITES.includes('peers'))('lists its peers for 60 s', async () => {
      const run = await launch(mode, `${mode}-peers`)
      const started = Date.now()
      const seen: Array<[number, number]> = []
      while (Date.now() - started < PEERS_FOR_MS) {
        await nodeAnswers(2_000)
        const peers = await peersOf()
        seen.push([Math.round((Date.now() - started) / 1000), peers])
        run.log(`[peers] ${String(peers)}`)
        await delay(5_000)
      }
      console.log(`[swarm tunnel live] ${mode} peers by second: ${JSON.stringify(seen)}`)
    }, 180_000)

    const opens = SITES.filter((site) => site !== 'peers').flatMap((site) => Array.from({ length: TIMES }, (_, index) => [site, index + 1] as const))
    it.each(opens)('opens %s (%i)', async (site, index) => {
      const label = `${mode}-${site}-${String(index)}`
      const run = await launch(mode, label)
      const started = Date.now()
      await clickAddressBarRetrying(run.chrome, site)
      let last = ''
      let askedAt = Date.now()
      let opened: number | undefined
      while (opened === undefined && Date.now() - started < OPEN_BY_MS) {
        await delay(1_000)
        const seen = await run.app.evaluate(async ({ webContents }, host) => {
          const contents = webContents.getAllWebContents().find((one) => !one.isDestroyed() && URL.parse(one.getURL())?.hostname === host)
          if (contents === undefined) return { urls: webContents.getAllWebContents().map((one) => one.getURL()), title: '', words: '', length: 0 }
          const read = await contents.executeJavaScript('({ title: document.title, words: document.body?.innerText ?? "" })').catch(() => ({ title: '', words: '' })) as { title: string, words: string }
          return { urls: [contents.getURL()], title: read.title, words: read.words.replace(/\s+/g, ' ').slice(0, 200), length: read.words.length }
        }, site).catch(() => undefined)
        if (seen === undefined) continue
        const line = JSON.stringify([seen.urls, seen.title, seen.words])
        if (line !== last) { run.log(`[tab] ${line}`); last = line }
        if (seen.title !== '' && !/^Cannot /.test(seen.title) && seen.length > 400) opened = Date.now() - started
        else if (/^Cannot /.test(seen.title) && Date.now() - askedAt > 8_000) {
          askedAt = Date.now()
          await clickAddressBarRetrying(run.chrome, site)
        }
      }
      await delay(3_000)
      const picture = await run.app.evaluate(async ({ webContents }, host) => {
        const contents = webContents.getAllWebContents().find((one) => !one.isDestroyed() && URL.parse(one.getURL())?.hostname === host)
        return contents === undefined ? undefined : (await contents.capturePage()).toPNG().toString('base64')
      }, site).catch(() => undefined)
      if (picture !== undefined) writeFileSync(join(OUT, `${label}.png`), Buffer.from(picture, 'base64'))
      const result = `[swarm tunnel live] ${label}: ${opened === undefined ? `not opened in ${String(OPEN_BY_MS / 1000)} s` : `${String(opened / 1000)} s`}; last ${last.slice(0, 300)}`
      appendFileSync(join(OUT, 'results.txt'), `${result}\n`)
      console.log(result)
    }, OPEN_BY_MS + 120_000)
  })
})
