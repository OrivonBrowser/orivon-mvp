// The record of found domains reaches the name router and goes with its proxy. A profile that holds a domain found for the person's own proxy (and one found for another
// address, which the settings no longer name) starts, and:
//   - the domain is a group of its own in the router's table, on the engine path, and the other address's is not: it went with the proxy it was found for, at the start;
//   - switched off, the group is the one that answers nothing, so a name under it takes the integration path with no row to ask, and switched on it is the engine's again;
//   - a domain the root zone holds or a reserved name (`.alt`) is refused, and a domain recorded for the proxy joins the table;
//   - the file the profile keeps says what the table holds, at each change;
//   - clearing the proxy's address, from the Settings page as a person does, forgets its domains: the table loses the group, and so does the file.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-found-domains-record.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { foundDomainsList, foundDomainsOnDisk, foundDomainsSeamReady, foundTable, recordFoundDomain, seedFoundDomains, setFoundDomainState } from '../support/found-domains-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const HOST = 'shop.tunnelled'
const OTHER_HOST = 'shop.elsewhere-tld'

let proxy: Socks5Fixture
let app: ElectronApplication
let chrome: Page
let userData = ''
let scratch = ''

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-found-domains-e2e-'))
  proxy = await startSocks5Fixture({})
  const address = `127.0.0.1:${String(proxy.port)}`
  const launched = await launchShell({
    seedProfile: async (userDataDir) => {
      userData = userDataDir
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': address } }))
      // One domain found for the address the settings name, one for an address they no longer do.
      seedFoundDomains(userDataDir, [
        { domain: '.tunnelled', carrier: { kind: 'socks5', address } },
        { domain: '.elsewhere-tld', carrier: { kind: 'socks5', address: '127.0.0.1:1' } }
      ])
    }
  })
  app = launched.app
  chrome = launched.chrome
}, 240_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await proxy?.close()
  if (scratch !== '') rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('feeds the domain found for the proxy to the router as a group on the engine path, and forgets the one found for an address the proxy no longer has', async () => {
  expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
  expect(await waitFor(async () => (await foundDomainsList(app)).map((record) => record.domain).join() === '.tunnelled'), 'the other address\'s domain went at the start').toBe(true)
  const table = await foundTable(app, HOST, OTHER_HOST, 'shop.example.com')
  expect(table.snapshot.table).toBe('fed')
  expect(table.snapshot.engine).toContain('tunnelled')
  expect(table.snapshot.engine).not.toContain('elsewhere-tld')
  expect(table.snapshot.integration).not.toContain('tunnelled')
  expect(table.paths).toEqual({ [HOST]: 'engine', [OTHER_HOST]: 'engine', 'shop.example.com': 'engine' })
  expect(foundDomainsOnDisk(userData)).toEqual(['.tunnelled'])
}, QA_TEST_TIMEOUT_MS)

it('keeps a name under a domain switched off on the integration path with nothing to ask, and under it switched on on the engine path', async () => {
  expect(await setFoundDomainState(app, '.tunnelled', 'off')).toBe(true)
  const off = await foundTable(app, HOST)
  expect(off.snapshot.integration).toContain('tunnelled')
  expect(off.snapshot.engine).not.toContain('tunnelled')
  expect(off.paths[HOST]).toBe('integration')
  expect(await setFoundDomainState(app, '.tunnelled', 'on')).toBe(true)
  const on = await foundTable(app, HOST)
  expect(on.snapshot.engine).toContain('tunnelled')
  expect(on.snapshot.integration).not.toContain('tunnelled')
  expect(on.paths[HOST]).toBe('engine')
}, QA_TEST_TIMEOUT_MS)

it('refuses a domain DNS serves and a reserved name, and records a domain for the proxy, which joins the table and the file', async () => {
  const carrier = { kind: 'socks5' as const, address: `127.0.0.1:${String(proxy.port)}` }
  expect(await recordFoundDomain(app, '.com', carrier)).toEqual({ ok: false, reason: 'unfit' })
  expect(await recordFoundDomain(app, '.alt', carrier)).toEqual({ ok: false, reason: 'unfit' })
  expect(await recordFoundDomain(app, '.tunnelled', carrier)).toEqual({ ok: false, reason: 'known' })
  expect(await recordFoundDomain(app, '.second-tld', carrier)).toMatchObject({ ok: true })
  expect((await foundTable(app)).snapshot.engine).toEqual(expect.arrayContaining(['second-tld', 'tunnelled']))
  expect(foundDomainsOnDisk(userData)).toEqual(['.tunnelled', '.second-tld'])
}, QA_TEST_TIMEOUT_MS)

it('forgets every domain found for the proxy when its address is cleared in Settings, from the router and from the file', async () => {
  const settings = await openSettings(app, chrome, '/tunnels')
  const answer = await settings.evaluate(async () => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('settings', { type: 'set', key: 'network.route.proxy', value: '' }))
  expect(answer).toMatchObject({ ok: true })
  expect(await waitFor(async () => (await foundDomainsList(app)).length === 0)).toBe(true)
  const table = await foundTable(app, HOST)
  for (const domain of ['tunnelled', 'second-tld']) {
    expect(table.snapshot.engine, domain).not.toContain(domain)
    expect(table.snapshot.integration, domain).not.toContain(domain)
  }
  expect(table.paths[HOST]).toBe('engine')
  expect(foundDomainsOnDisk(userData)).toEqual([])
  await settings.close()
}, QA_TEST_TIMEOUT_MS)
