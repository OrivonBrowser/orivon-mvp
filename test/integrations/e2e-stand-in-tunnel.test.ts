// The stand-in tunnel the tunnel specs run on carries a website and is logged: added beside the build's packets and chosen for one site.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitForTab } from '../support/smoke-helpers.mjs'
import { standInTunnel } from '../support/stand-in-tunnel.js'

const NAME = 'plain.standin.test'
/** The members of the test build's tunnel seam this spec calls. */
interface Seam { activate: (principal: string) => { ok: boolean }, keyOf: (principal: string) => string, choose: (origin: string, key: string) => Promise<void> }
const cleanups: Array<() => Promise<void> | void> = []

afterAll(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('a website arrives through the stand-in tunnel, which logs what it was asked, and nothing goes direct', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-stand-in-e2e-'))
  cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
  let direct = 0
  const host = async (title: string, count: () => void): Promise<number> => {
    const server = createServer((_request, response) => { count(); response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${title}</title>${title}`) })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    cleanups.push(() => { server.closeAllConnections(); server.close() })
    return (server.address() as AddressInfo).port
  }
  const decoy = await host('direct', () => { direct += 1 })
  const real = await host('tunnelled', () => {})
  const logFile = join(dir, 'fake.log')
  writeFileSync(logFile, '')
  const configFile = join(dir, 'fake.json')
  writeFileSync(configFile, JSON.stringify({ log: logFile, targets: { [`${NAME}:${String(decoy)}`]: { host: '127.0.0.1', port: real } } }))
  const stand = await standInTunnel(configFile, { alongside: true })
  cleanups.push(stand.close)

  const principal = integrationPrincipal('https://stand-in.example', 'nym') ?? ''
  const { app, chrome } = await launchShell({ env: stand.env, args: [`--host-resolver-rules=MAP ${NAME} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] })
  cleanups.push(async () => { await app.close().catch(() => {}) })

  const url = `http://${NAME}:${String(decoy)}/`
  // The stand-in's row arrives with the packets: it is switched on as soon as it is there, and this site is given it.
  const switchedOn = async (): Promise<boolean> => await app.evaluate((_electron, asked) => (globalThis as unknown as { __orivonDevThirdPartyTunnel: Seam }).__orivonDevThirdPartyTunnel.activate(asked as string).ok, principal)
  await expect.poll(switchedOn, { timeout: 60_000 }).toBe(true)
  await app.evaluate(async (_electron, [asked, origin]) => {
    const seam = (globalThis as unknown as { __orivonDevThirdPartyTunnel: Seam }).__orivonDevThirdPartyTunnel
    await seam.choose(origin!, seam.keyOf(asked as string))
  }, [principal, new URL(url).origin])

  await clickAddressBarRetrying(chrome, url)
  expect((await waitForTab(chrome, { address: url, title: 'tunnelled' }, 60_000)).ok, readFileSync(logFile, 'utf8')).toBe(true)
  expect(readFileSync(logFile, 'utf8')).toMatch(new RegExp(`^tcp [^ ]+ ${NAME.replaceAll('.', '\\.')}:${String(decoy)}$`, 'm'))
  expect(direct, 'the decoy on the same address was never reached').toBe(0)
}, 3 * QA_TEST_TIMEOUT_MS)
