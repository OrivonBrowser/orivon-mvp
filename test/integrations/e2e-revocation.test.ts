// The kill switch, in the real shell: a revocation list that names an installed integration turns it off while the browser runs
// and keeps it off across a restart, a name the list no longer holds can be added again, and a private window fetches nothing and
// starts on the copy of the list the profile kept. The browser asks a list served on this computer (the test build's address for
// it, asked every second), so the spec swaps the list between two of its fetches.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-revocation.test.ts
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { REVOCATION_FORMAT } from '../../src/integrations/revocations.js'
import type { RevocationList } from '../../src/integrations/revocations.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { installedRows } from '../support/preinstalled-packets.js'
import { readCachedRevocations, writeCachedRevocations } from '../../src/main/integrations/revocation-store.js'
import { REVOCATIONS_CHECKED_FILE, REVOCATIONS_FILE } from '../../src/main/integrations/stored-file.js'
import { moduleJson } from '../../src/standards/tests/module-fixture.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { waitFor, delay } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, startServer, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { providerFiles, scoreSiteFiles } from '../apps/integrations/score-site/site.mjs'
import { feedCid, feedText } from './catalogue-support.js'

const SITE = 'scoresite.eth'
const PROVIDER = 'scoreprov.eth'
const ORIGIN = `https://${SITE}`
const TRADE = `TRADE_0_1@${SITE}`
const IDS = ['score', 'catalogue', 'search', 'trade']
const REASON = 'It sent the addresses a person typed to a third party.'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 240_000
/** How long a fetch that must not happen is given to happen: several of the test build's one-second asks. */
const ABSENCE_SETTLE_MS = 3_000
/** The test build asks within a second of its start, and again each second. */
const FETCH_TIMEOUT_MS = 30_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
const listAt = (issuedMs: number, entries: unknown[] = []): string =>
  JSON.stringify({ format: REVOCATION_FORMAT, issued: new Date(Math.floor(issuedMs / 1000) * 1000).toISOString(), entries })

/** A revocation list served on this computer, whole or missing, and how often it was asked for. */
interface ListServer extends FixtureServer {
  /** What `/revocations.json` answers; undefined answers that there is none. */
  body: string | undefined
  readonly hits: number
  readonly address: string
}

async function serveList (initial: string | undefined): Promise<ListServer> {
  const state: { body: string | undefined, hits: number } = { body: initial, hits: 0 }
  const server = await startServer((req, res) => {
    if (req.url !== '/revocations.json') {
      res.writeHead(404).end()
      return
    }
    state.hits += 1
    if (state.body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(state.body)
  })
  return {
    ...server,
    address: `${server.origin}/revocations.json`,
    get body () { return state.body },
    set body (value: string | undefined) { state.body = value },
    get hits () { return state.hits }
  }
}

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[], refusals?: ReadonlyArray<{ code: string, words: string }> }>
  readonly removals: Array<{ ok: boolean, reason?: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

async function startInstall (app: ElectronApplication, ids?: string[]): Promise<void> {
  await app.evaluate((_, [url, only]) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string, ids?: string[]) => void } }).__orivonDevIntegrationInstall
    hook.install(url as string, only as string[] | undefined)
  }, [`${ORIGIN}/`, ids] as const)
}

async function startRemoval (app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate((_, removed) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(removed as string)
  }, `${ORIGIN}#${id}`)
}

async function openQuestion (app: ElectronApplication): Promise<Page> {
  try {
    return await waitQuestion(app, 90_000)
  } catch (error) {
    throw new Error(`no question opened; the install ended as ${JSON.stringify((await hookState(app)).outcomes)}`, { cause: error })
  }
}

async function outcome (app: ElectronApplication, count: number): Promise<Hook['outcomes'][number]> {
  expect(await waitFor(async () => (await hookState(app)).outcomes.length === count, 90_000)).toBe(true)
  return (await hookState(app)).outcomes[count - 1]!
}

async function removal (app: ElectronApplication, count: number): Promise<Hook['removals'][number]> {
  expect(await waitFor(async () => (await hookState(app)).removals.length === count, 30_000)).toBe(true)
  return (await hookState(app)).removals[count - 1]!
}

const statesOf = (userData: string): Record<string, string> =>
  Object.fromEntries(installedRows(userData).map((entry) => [entry.id.slice(ORIGIN.length + 1), entry.state]))
const issuedOf = (userData: string): number | undefined => readCachedRevocations(userData)?.issued
const issuedMs = (body: string): number => Date.parse((JSON.parse(body) as { issued: string }).issued)

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

it('a list that names an installed integration turns it off while the browser runs and across a restart, and a list that no longer names it lets it be added again', async () => {
  await runPhase('integration-revocation', async (check) => {
    const module = moduleJson()
    module.code = TRADE
    const body = JSON.stringify(module)
    const standard = { code: TRADE, file: 'trade.json', body, hash: sha256(body) }
    const feed = feedText('Fixture feed', [{ address: 'fixture.eth', name: 'Fixture entry' }])
    const site = await withDeclaredTree(scoreSiteFiles({ version: '1.0.0', scoreAddress: PROVIDER, feedUrl: `ipfs://${await feedCid(feed)}`, standard }))
    const first = listAt(Date.now())
    const server = await serveList(first)
    cleanups.push(async () => { await server.close() })
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: site, provider: providerFiles(), feed }, {})
      const env = { ORIVON_TEST_REVOCATIONS_URL: server.address }
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' }, owners: ownedByPublisher(SITE), env })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // The first list is asked for, taken and kept.
      check(`the list is fetched and kept (${String(issuedOf(userData))})`, await waitFor(() => issuedOf(userData) === issuedMs(first), FETCH_TIMEOUT_MS))
      check('the time of the answer is kept beside it', existsSync(join(userData, 'integrations', REVOCATIONS_CHECKED_FILE)))

      await startInstall(app)
      const asked = await openQuestion(app)
      await asked.waitForSelector('.q:not(.arming)')
      check(`the question names the integrations (${(await readQuestion(asked)).title})`, (await readQuestion(asked)).title.startsWith('Add 4 integrations from '))
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`all four are added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 4)
      const before = statesOf(userData)
      check(`none of them is off (${JSON.stringify(before)})`, IDS.every((id) => before[id] !== undefined && before[id] !== 'off'))

      // A list that names the search integration by the hash of its declaration, while the browser runs.
      const hash = readStoredGrants(userData).find((record) => record.declarationId === 'search')?.declarationHash ?? ''
      check(`the search integration has the hash of its declaration (${hash})`, /^[0-9a-f]{64}$/.test(hash))
      const second = listAt(Date.now() + 60_000, [{ kind: 'hash', value: hash, reason: REASON }])
      server.body = second
      check('the newer list is taken and kept', await waitFor(() => issuedOf(userData) === issuedMs(second), FETCH_TIMEOUT_MS))
      check(`the integration it names is off (${JSON.stringify(statesOf(userData))})`, await waitFor(() => statesOf(userData)['search'] === 'off', FETCH_TIMEOUT_MS))
      check('and the others are as they were', IDS.filter((id) => id !== 'search').every((id) => statesOf(userData)[id] === before[id]))
      check('no question was asked of the person', await questionGone(app))

      // Across a restart, with the list gone from where it was published.
      await closeElectron(app, { keepProfile: true })
      app = undefined
      server.body = undefined
      const hitsBefore = server.hits
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' }, owners: ownedByPublisher(SITE), reuse: userData, env })
      await stubNativeDialogs(app)
      check('the browser asks again after it starts', await waitFor(() => server.hits > hitsBefore, FETCH_TIMEOUT_MS))
      check(`an answer of none changes nothing: the integration stays off (${JSON.stringify(statesOf(userData))})`, statesOf(userData)['search'] === 'off')
      check('and the list kept is still the one that named it', issuedOf(userData) === issuedMs(second))

      // A revoked integration can be removed, and cannot be added while the list names it.
      await startRemoval(app, 'search')
      check('removing it succeeds', (await removal(app, 1)).ok === true)
      await startInstall(app, ['search'])
      const refused = await outcome(app, 1)
      const words = refused.refusals?.[0]?.words ?? ''
      check(`adding it is refused with the reason (${JSON.stringify(refused)})`, refused.outcome === 'refused' && refused.refusals?.[0]?.code === 'revoked' && words === `Orivon has turned this integration off: ${REASON}`)
      check('no question was asked', await questionGone(app))
      check('and nothing was added', statesOf(userData)['search'] === undefined)

      // A newer list that no longer names it lets the person add it again.
      const third = listAt(Date.now() + 120_000)
      server.body = third
      check('the list that no longer names it is taken', await waitFor(() => issuedOf(userData) === issuedMs(third), FETCH_TIMEOUT_MS))
      await startInstall(app, ['search'])
      const again = await openQuestion(app)
      check(`adding it asks the question again (${(await readQuestion(again)).title})`, (await readQuestion(again)).title.startsWith('Add Site search to your browser?'))
      await answerQuestion(app, 'Cancel')
      check('Cancel is an outcome of cancelled', (await outcome(app, 2)).outcome === 'cancelled')
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a private window asks for no list and starts on the copy of the one the profile kept', async () => {
  const server = await serveList(listAt(Date.now() + 60_000))
  cleanups.push(async () => { await server.close() })
  const kept: RevocationList = { issued: issuedMs(listAt(Date.now() + 30_000)), entries: [{ kind: 'origin', value: 'https://bad.example', reason: REASON }] }
  let home = ''
  const { app } = await launchShell({
    args: ['--orivon-private'],
    env: { ORIVON_TEST_REVOCATIONS_URL: server.address },
    seedProfile: async (dir: string) => { home = dir; writeCachedRevocations(dir, kept) }
  })
  cleanups.push(async () => { await closeElectron(app) })
  const session = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
  expect(session).not.toBe(home)

  expect(readCachedRevocations(session)).toEqual(kept)
  await delay(ABSENCE_SETTLE_MS)
  expect(server.hits).toBe(0)
  expect(readCachedRevocations(home)).toEqual(kept)
  expect(readFileSync(join(session, 'integrations', REVOCATIONS_FILE), 'utf8')).toBe(readFileSync(join(home, 'integrations', REVOCATIONS_FILE), 'utf8'))
  expect(existsSync(join(session, 'integrations', REVOCATIONS_CHECKED_FILE))).toBe(false)
  expect(existsSync(join(home, 'integrations', REVOCATIONS_CHECKED_FILE))).toBe(false)
}, QA_TEST_TIMEOUT_MS)
