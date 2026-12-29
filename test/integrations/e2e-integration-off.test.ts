// An integration that is switched off, by the person or by Orivon's revocation list, loses its running host at once and keeps its
// data; switched on again, its Background host starts without a restart of the browser. The seal probe's tunnel runs in the
// background, declares a connect so its host has `net`, and stores a token in its session, so the spec can tell the host that left from the data that stayed. A second case
// switches off a node that holds a grant from its install: while it is off its host is gone and a start is refused, and switched on
// again the grant the install made serves it as before, with nothing asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-off.test.ts
import { existsSync } from 'node:fs'
import { afterAll, afterEach, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { REVOCATION_FORMAT } from '../../src/integrations/revocations.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { startServer } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { HERMETIC_RESOLVER, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { seam } from './channel-support.js'
import { FIXTURE_NODE, FIXTURE_NODE_ROW, listFixtureNode, probeFixtureGrants } from './node-port-listing.js'
import { PROBE, PROBE_ORIGIN, hostPids, launchSites, liveHosts, lifetimeOf, reaches, startHost } from './lifetime-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
const TOKEN = 'kept-while-switched-off'
const REASON = 'It sent the addresses a person typed to a third party.'
const PROBE_ID = `${PROBE_ORIGIN}#probe`
/** Past the supervisor's first restart backoff (one second), so a host that came back on its own would show. */
const PAST_RESTART_MS = 2_500
/** The test build asks for the list within a second of its start, and again each second. */
const FETCH_TIMEOUT_MS = 30_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

interface Stores { readonly localStorage: string | null, readonly indexedDB: string | null, readonly cacheStorage: string | null, readonly opfs: string | null }
interface HostFacts { readonly storagePath: string | null }

const listAt = (issuedMs: number, entries: unknown[] = []): string =>
  JSON.stringify({ format: REVOCATION_FORMAT, issued: new Date(Math.floor(issuedMs / 1000) * 1000).toISOString(), entries })

const request = async (page: Page, command: object): Promise<{ ok: boolean, reason?: string }> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<{ ok: boolean, reason?: string }> } }).orivonInternal.request('integrations', body), command)

/** A revocation list served on this computer; the body is swapped between two of the browser's asks. */
async function serveList (initial: string): Promise<FixtureServer & { body: string, readonly address: string }> {
  const state = { body: initial }
  const server = await startServer((req, res) => {
    if (req.url !== '/revocations.json') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(state.body)
  })
  return { ...server, address: `${server.origin}/revocations.json`, get body () { return state.body }, set body (value: string) { state.body = value } }
}

it('a Background integration switched off by the person or turned off by Orivon loses its host at once, keeps what the host stored, and starts again when it is switched on', async () => {
  await runPhase('integration-off', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[integration-off] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const server = await serveList(listAt(Date.now()))
    cleanups.push(async () => { await server.close() })
    const run = await launchSites({ nodeBackground: false, probe: true, probeNet: true, env: { ORIVON_TEST_REVOCATIONS_URL: server.address } })
    try {
      await run.relaunch()
      const { app } = run
      const stateOfProbe = (): string | undefined => readInstalledEntries(profileOf(app)).find((entry) => entry.id === PROBE_ID)?.state
      const gone = async (): Promise<boolean> => !(await liveHosts(app)).includes(PROBE) && (await hostPids(app)).length === 0

      check('the Background integration is running with no tab of its site open', await reaches(app, PROBE, ['running']) !== undefined && (await liveHosts(app)).includes(PROBE))
      const [facts] = await seam<HostFacts[]>(app, 'hosts')
      const storage = facts?.storagePath ?? ''
      await seam(app, 'call', PROBE, 'fillStores', TOKEN)
      const stored = await seam<Stores>(app, 'call', PROBE, 'readStores')
      check(`its host stored the token in the session (${JSON.stringify(stored)})`, storage !== '' && existsSync(storage) && stored.localStorage === TOKEN && stored.indexedDB === TOKEN)

      const page = await openIntegrations(app, findChrome(app))
      const off = await request(page, { type: 'setState', id: PROBE_ID, key: 'browser', state: 'off' })
      check(`the person switches it off (${JSON.stringify(off)})`, off.ok && stateOfProbe() === 'off')
      check('its host exits at once: the pool holds none and no renderer is left', await waitFor(gone, 30_000))
      check('and the manager says it is idle, not failing', (await lifetimeOf(app, PROBE)).state === 'idle')
      await new Promise<void>((resolve) => { setTimeout(resolve, PAST_RESTART_MS) })
      const refused = await startHost(app, PROBE)
      check(`nothing brings it back while it is off, and a start is refused (${JSON.stringify(refused)})`, await gone() && !refused.ok)
      check('the session the host stored in is still on disk', existsSync(storage))

      const on = await request(page, { type: 'setState', id: PROBE_ID, key: 'browser', state: 'on' })
      check(`the person switches it on (${JSON.stringify(on)})`, on.ok && stateOfProbe() === 'on')
      check('its Background host starts again without the browser restarting', await waitFor(async () => (await liveHosts(app)).includes(PROBE), 30_000) && await reaches(app, PROBE, ['running']) !== undefined)
      const kept = await seam<Stores>(app, 'call', PROBE, 'readStores')
      check(`and it reads what the first host stored (${JSON.stringify(kept)})`, kept.localStorage === TOKEN && kept.indexedDB === TOKEN && kept.cacheStorage === TOKEN && kept.opfs === TOKEN)

      server.body = listAt(Date.now() + 60_000, [{ kind: 'origin', value: PROBE_ORIGIN, reason: REASON }])
      check('Orivon turns it off from a newer list while the browser runs', await waitFor(() => stateOfProbe() === 'off', FETCH_TIMEOUT_MS))
      check('its host exits at once', await waitFor(gone, 30_000))
      await new Promise<void>((resolve) => { setTimeout(resolve, PAST_RESTART_MS) })
      check('and stays gone, with its session on disk', await gone() && existsSync(storage))
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a node switched off has no host and is refused a start, and switched on again it is served by the grant its install made, with nothing asked', async () => {
  await runPhase('integration-off-grants', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[integration-off-grants] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const listing = await listFixtureNode()
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: listing.env })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      const gone = async (): Promise<boolean> => !(await liveHosts(running)).includes(FIXTURE_NODE)

      const first = await probeFixtureGrants(running)
      check(`the install granted the node a listener at the port its declaration lists, and refused the next (${JSON.stringify(first)})`, first.started && first.listed.ok && !first.unlisted.ok && first.unlisted.code === 'denied')

      const page = await openIntegrations(running, chrome)
      const off = await request(page, { type: 'setState', ...FIXTURE_NODE_ROW, state: 'off' })
      check(`the person switches the node off (${JSON.stringify(off)})`, off.ok)
      check('its host exits at once', await waitFor(gone, 30_000))
      await new Promise<void>((resolve) => { setTimeout(resolve, PAST_RESTART_MS) })
      const refused = await startHost(running, FIXTURE_NODE)
      check(`nothing brings it back while it is off, and a start is refused (${JSON.stringify(refused)})`, await gone() && !refused.ok)

      const on = await request(page, { type: 'setState', ...FIXTURE_NODE_ROW, state: 'on' })
      check(`the person switches it on (${JSON.stringify(on)})`, on.ok)
      const again = await probeFixtureGrants(running)
      check(`the grant its install made serves it again with nothing asked, and still refuses the next port (${JSON.stringify(again)})`, again.started && again.listed.ok && !again.unlisted.ok && again.unlisted.code === 'denied')
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)
