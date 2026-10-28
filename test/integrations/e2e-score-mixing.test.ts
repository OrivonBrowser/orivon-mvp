// Several Web3 Score providers on at once: the level the shield shows is the first provider's in the person's order, named, and a
// later provider's takes its place only when the first has no score for the page or cannot be read; with mixing off only the first
// provider is asked, so a second one learns nothing. The providers are two installed integrations of the registry, served over TLS
// from loopback (Chromium is told to trust their key); the pages are loopback origins in developer mode, whose served DDOC tree
// gives them an identifier (src/main/dev/local-ddoc.ts). The profile seed names no provider, so the official one is off and
// nothing is asked of the network.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-score-mixing.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { delay } from '../support/smoke-helpers.mjs'
import { bucketFile, bucketOf, readScore, startSite } from '../web3/score-provider-support.js'

const BOTH = 'sha256:' + '4d'.repeat(32)
const ONLY_SECOND = 'sha256:' + '5e'.repeat(32)
const FIRST_NAME = 'First provider'
const SECOND_NAME = 'Second provider'
/** How long a request that must not happen is given to happen. */
const ABSENCE_SETTLE_MS = 1_500
const LAUNCHES = 3
const TEST_TIMEOUT_MS = LAUNCHES * (ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS + 60_000)

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Provider {
  readonly server: Server
  readonly address: string
  /** Every path asked of it, in order. */
  readonly asked: string[]
  /** While set, its description does not exist, so the provider cannot be read. */
  down: boolean
}

async function startProvider (tls: { cert: string, key: string }, name: string, levels: Readonly<Record<string, number>>): Promise<Provider> {
  const asked: string[] = []
  const provider: Pick<Provider, 'asked' | 'down'> = { asked, down: false }
  const files = new Map<string, string>([
    ['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name, bucketHexChars: 2 })],
    ...Object.entries(levels).map(([id, level]): [string, string] => [`/score/website/${bucketOf(id)}.json`, bucketFile(id, level)])
  ])
  const server = createServer(tls, (req, res) => {
    const path = req.url ?? ''
    asked.push(path)
    const body = files.get(path)
    if (body === undefined || (provider.down && path === '/score/provider.json')) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return Object.assign(provider, { server, address: `https://127.0.0.1:${String((server.address() as AddressInfo).port)}/score` })
}

/** The profile as the previous session left it: both providers installed, in this order, so the first is the one trusted most. */
function seedProviders (dir: string, providers: readonly Provider[]): void {
  const profile = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  providers.forEach((provider, index) => {
    const declaration: Integration = { type: 'web3-score', id: `provider-${String(index + 1)}`, name: index === 0 ? FIRST_NAME : SECOND_NAME, address: provider.address }
    const added = profile.install({ builtIn: false, origin: `https://provider-${String(index + 1)}.example`, declaration, declarationHash: declarationHashOf(declaration), key: 'web3-score', installedAt: 10 + index })
    expect(added.ok).toBe(true)
  })
}

it('shows the first provider\'s level and names it, falls to the next when the first cannot judge, and asks only the first with mixing off', async () => {
  await runPhase('score-mixing', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-score-mixing-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const first = await startProvider(tls, FIRST_NAME, { [BOTH]: 3 })
    const second = await startProvider(tls, SECOND_NAME, { [BOTH]: 4, [ONLY_SECOND]: 4 })
    const both = await startSite('both fixture', BOTH)
    const onlySecond = await startSite('only second fixture', ONLY_SECOND)
    const urlOf = (site: { port: number }): string => `http://127.0.0.1:${String(site.port)}/`

    const launch = async (values: Record<string, unknown>): Promise<ElectronApplication> => await launchElectron({
      appPath: '.',
      args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
      env: { ORIVON_DEV_ORIGINS: '1' },
      seedProfile: async (profile: string) => {
        await mkdir(profile, { recursive: true })
        await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values }))
        seedProviders(profile, [first, second])
      }
    })

    let app: ElectronApplication | undefined
    try {
      app = await launch({})
      await navigateToFixture(app, urlOf(both), 'both fixture')
      const shown = await readScore(app, '3')
      check(`the shield paints the first provider's Level 3 though the second rates the page 4 (${shown.level})`, shown.level === '3')
      check(`its label names the first provider and not the second (${shown.label})`, shown.label.includes(`judged by ${FIRST_NAME}`) && !shown.label.includes(SECOND_NAME))
      check('the Web3 Score page names the first provider as the judge', shown.text.includes(`judged by ${FIRST_NAME} (${first.address})`))
      check('both providers were asked for the page\'s bucket', first.asked.includes(`/score/website/${bucketOf(BOTH)}.json`) && second.asked.includes(`/score/website/${bucketOf(BOTH)}.json`))

      await navigateToFixture(app, urlOf(onlySecond), 'only second fixture')
      const fallen = await readScore(app, '4')
      check(`a page the first provider has no score for shows the second's Level 4 (${fallen.level})`, fallen.level === '4')
      check(`its label names the second provider (${fallen.label})`, fallen.label.includes(`judged by ${SECOND_NAME}`) && !fallen.label.includes(FIRST_NAME))

      const leaked = [...first.asked, ...second.asked].filter((path) => [BOTH, ONLY_SECOND].some((id) => path.includes(id.slice(7))))
      check(`neither provider was asked for anything but its description and buckets (${[...first.asked, ...second.asked].join(', ')})`, leaked.length === 0 && [...first.asked, ...second.asked].every((path) => /^\/score\/(provider\.json|website\/[0-9a-f]{2}\.json)$/.test(path)))
      await closeElectronApp(app)
      app = undefined

      first.asked.length = 0
      second.asked.length = 0
      app = await launch({ 'web3.scoreMix': false })
      await navigateToFixture(app, urlOf(onlySecond), 'only second fixture')
      const alone = await readScore(app, '2')
      check(`with mixing off the same page keeps its observed Level 2 (${alone.level})`, alone.level === '2')
      check('the page says the first provider has no score for it', alone.text.includes(`${FIRST_NAME} has no score for this page`))
      await delay(ABSENCE_SETTLE_MS)
      check(`the second provider was not asked anything (${second.asked.join(', ')})`, second.asked.length === 0)
      check('the first provider was asked for the page\'s bucket', first.asked.includes(`/score/website/${bucketOf(ONLY_SECOND)}.json`))
      await closeElectronApp(app)
      app = undefined

      first.down = true
      app = await launch({})
      await navigateToFixture(app, urlOf(both), 'both fixture')
      const unread = await readScore(app, '4')
      check(`a first provider that cannot be read leaves the second's Level 4 (${unread.level})`, unread.level === '4')
      check(`the label names the second provider (${unread.label})`, unread.label.includes(`judged by ${SECOND_NAME}`))
      expect([shown.level, fallen.level, alone.level, unread.level]).toEqual(['3', '4', '2', '4'])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      for (const { server } of [first, second, both, onlySecond]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
