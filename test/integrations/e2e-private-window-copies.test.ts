// What a private window lists of the integrations a site offered: two score providers, which the person allowed in private
// windows, and a search engine, which they did not. The profile is launched three times: normally, where all are listed;
// as a private window (`--orivon-private`), where the providers are listed beside the built-ins and the engine is not, and a
// reorder made there changes nothing on disk; and normally again, where the order is the one the person left and all are
// listed. A private window opened from a running profile is given the same copy before it starts. The packets the build lists
// are left out of the launches (`writeListing([], [])`): the subject is the copy, and a listed provider, as any added one, is
// not in a private window until the person allows it there.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-private-window-copies.test.ts
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Integration, Manifest } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { installedRow, openIntegrations, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { shippedEngines } from '../support/shipped-engines.js'
import type { ShippedEngine } from '../support/shipped-engines.js'
import { writeListing } from './preinstalled-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { grantApp } from '../app-behaviours/app-behaviour-support.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { seam } from './channel-support.js'
import { privatePeer } from '../window/private-peer.js'
import type { PrivatePeer } from '../window/private-peer.js'

const ORIGIN = 'https://score.example'
const PROVIDER: Integration = { type: 'web3-score', id: 'provider', name: 'Score site', address: 'https://score.example/score' }
const SECOND: Integration = { type: 'web3-score', id: 'second', name: 'Second site', address: 'https://score.example/second' }
const ENGINE: Integration = { type: 'search', id: 'engine', name: 'Site search', url: `${ORIGIN}/?q=%s` }
const PROVIDER_ID = `${ORIGIN}#provider`
const SECOND_ID = `${ORIGIN}#second`
const ENGINE_ID = `${ORIGIN}#engine`
/** How long a write that must not happen is given to happen. */
const ABSENCE_SETTLE_MS = 1_500

const principalOf = (declaration: Integration): string => integrationPrincipal(ORIGIN, declaration.id) ?? ''
/** The engines the browser comes with are added at a profile's first start as the rows and records of the sites its packets are, off in a private window as any added integration is: they are no part of what this profile seeds. */
let shipped: readonly ShippedEngine[] = []
const isPacketEngine = (id: string): boolean => shipped.some((engine) => engine.id === id)

function seed (dir: string): void {
  seedInstalled(dir, [installedRow(PROVIDER, 'web3-score', ORIGIN), installedRow(SECOND, 'web3-score', ORIGIN), installedRow(ENGINE, 'search', ORIGIN)], [PROVIDER_ID, SECOND_ID], [])
  seedGrant(dir, PROVIDER, {}, ORIGIN)
  seedGrant(dir, SECOND, {}, ORIGIN)
  seedGrant(dir, ENGINE, {}, ORIGIN)
}

const FILES = ['builtins.json', 'installed.json', 'grants.json'] as const
const readFiles = (folder: string): Record<string, string | undefined> =>
  Object.fromEntries(FILES.map((name) => [name, existsSync(join(folder, 'integrations', name)) ? readFileSync(join(folder, 'integrations', name), 'utf8') : undefined]))
const idsIn = (folder: string, file: 'installed.json'): string[] =>
  (JSON.parse(readFileSync(join(folder, 'integrations', file), 'utf8')) as { entries: Array<{ id: string }> }).entries.map((entry) => entry.id).filter((id) => !isPacketEngine(id))
const principalsIn = (folder: string): string[] =>
  (JSON.parse(readFileSync(join(folder, 'integrations', 'grants.json'), 'utf8')) as { grants: Array<{ principal: string }> }).grants.map((entry) => entry.principal)

const peerPids: number[] = []
const leftBehind: string[] = []
/** The launches add none of the packets the build lists. */
const noPackets = writeListing([], [])

beforeAll(async () => {
  shipped = await shippedEngines()
  expect(shipped.length, 'the build lists search engines of its own').toBeGreaterThan(0)
})

afterAll(async () => {
  noPackets.dispose()
  for (const pid of peerPids) { try { process.kill(-pid, 'SIGKILL') } catch { /* already gone */ } }
  for (const dir of leftBehind) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A type page drawn: its rows, or what it draws with none (the words of an empty list, the search page's panels with no engine in them), which a private window shows for a type whose every row is one the person did not allow there. */
async function listed (app: ElectronApplication, chrome: Page, type: string): Promise<{ page: Page, names: () => Promise<string[]> }> {
  const page = await openIntegrations(app, chrome, `/type/${type}`)
  await page.waitForSelector('.irow .row-name, .empty-state, .empty-key, .engine-panel')
  return { page, names: async () => (await page.locator('.irow .row-name').allTextContents()).map((name) => name.trim()) }
}

it('lists the providers the person allowed in private windows and not the engine they did not, and keeps what is moved there out of the profile', async () => {
  // ---- 1. a normal launch: both are listed, the provider after the built-in ----
  let home = ''
  const first = await launchShell({ env: noPackets.env, seedProfile: (dir: string) => { seed(dir) } })
  try {
    home = profileDirOf(first.app) ?? ''
    const scores = await listed(first.app, first.chrome, 'web3-score')
    expect(await scores.names()).toEqual(['Score site', 'Second site'])
    const engines = await listed(first.app, first.chrome, 'search')
    expect(await engines.names()).toContain('Site search')
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  const before = readFiles(home)
  expect(idsIn(home, 'installed.json')).toEqual([PROVIDER_ID, SECOND_ID, ENGINE_ID])

  // ---- 2. a private launch on the same profile ----
  const second = await launchShell({ args: ['--orivon-private'], reuseProfile: home })
  try {
    const session = await second.app.evaluate(({ app: electron }) => electron.getPath('userData'))
    expect(session).not.toBe(home)
    // Its copy holds the providers, with the record of what the person accepted for each, and nothing of the engine.
    expect(idsIn(session, 'installed.json')).toEqual([PROVIDER_ID, SECOND_ID])
    expect(principalsIn(session)).toEqual([principalOf(PROVIDER), principalOf(SECOND)])

    const scores = await listed(second.app, second.chrome, 'web3-score')
    expect(await scores.names()).toEqual(['Score site', 'Second site'])
    const engines = await listed(second.app, second.chrome, 'search')
    const engineNames = await engines.names()
    expect(engineNames).not.toContain('Site search')
    // The engines the browser comes with are added integrations too, and the person allowed none of them here.
    for (const engine of shipped) expect(engineNames, engine.name).not.toContain(engine.name)

    // A reorder made here is made for this window.
    const page = (await listed(second.app, second.chrome, 'web3-score')).page
    await page.locator('.irow', { hasText: 'Second site' }).locator('.drag-grip').focus()
    await page.keyboard.press('Alt+ArrowUp')
    expect(await waitFor(async () => (await page.locator('.irow .row-name').allTextContents()).map((name) => name.trim()).join() === 'Second site,Score site')).toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(readFiles(home)).toEqual(before)
    expect(mainOutput(second.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(second.app, { keepProfile: true })
  }

  // ---- 3. a normal launch again: the order is the one the person left ----
  const third = await launchShell({ env: noPackets.env, reuseProfile: home })
  try {
    const scores = await listed(third.app, third.chrome, 'web3-score')
    expect(await scores.names()).toEqual(['Score site', 'Second site'])
    const engines = await listed(third.app, third.chrome, 'search')
    expect(await engines.names()).toContain('Site search')
    expect(idsIn(home, 'installed.json')).toEqual([PROVIDER_ID, SECOND_ID, ENGINE_ID])
    expect(principalsIn(home).sort()).toEqual([principalOf(ENGINE), principalOf(PROVIDER), principalOf(SECOND)].sort())
  } finally {
    await closeElectron(third.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it.skipIf(process.platform !== 'linux')('starts a private window opened from a running profile with the copy of the providers and none of the engine', async () => {
  // Without the sandbox, as `test/window/e2e-profiles.test.ts` starts its peer: the process this one starts inherits nothing of it.
  const { app, chrome } = await launchShell({ sandbox: false, env: noPackets.env, seedProfile: (dir: string) => { seed(dir) } })
  try {
    const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('window.newPrivate') })
    let peer: PrivatePeer | undefined
    const found = await waitFor(() => { peer = privatePeer(userData); return peer !== undefined }, 30_000)
    if (!found) throw new Error(`no private process for ${userData}: ${mainOutput(app).split('\n').filter((line) => !/dbind|Permission/.test(line)).join('\n')}`)
    const { pids, dir } = peer as PrivatePeer
    peerPids.push(...pids)
    leftBehind.push(dir)
    // The process is only started when the copy is done, so what it was told to open already holds the provider.
    expect(idsIn(dir, 'installed.json')).toEqual([PROVIDER_ID, SECOND_ID])
    expect(principalsIn(dir)).toEqual([principalOf(PROVIDER), principalOf(SECOND)])
  } finally {
    for (const pid of peerPids) { try { process.kill(-pid, 'SIGKILL') } catch { /* already gone */ } }
    await delay(500)
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

const SECRETS_SITE = 'btcnode.eth'
const SECRETS_ORIGIN = `https://${SECRETS_SITE}`
const NODE_PRINCIPAL = integrationPrincipal(SECRETS_ORIGIN, 'node') ?? ''
const KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const SECRET = [7, 1, 4, 255, 0, 42]

interface Answer { readonly ok: boolean, readonly code?: string, readonly value?: boolean | number[] }
const probe = async (app: ElectronApplication, op: 'available' | 'encrypt' | 'decrypt', bytes: readonly number[] = []): Promise<Answer> => await seam<Answer>(app, 'call', NODE_PRINCIPAL, 'probeSecrets', { op, bytes })

it('[app:private-window-copy-opens-and-never-seals] the copy of an integration the person allowed in private windows opens what its principal sealed in the profile when the profile lends its identity, seals nothing, and opens nothing when none is lent', async () => {
  const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9' })) }, {})
  const secretsManifest: Manifest = { ...manifestOf('app.orivon.integrations.private-secrets', 'Secrets probe'), capabilities: { secrets: {} } }
  const grantSecrets = async (app: ElectronApplication): Promise<void> => { await grantApp(app, NODE_PRINCIPAL, secretsManifest, [{ capability: 'secrets', patterns: [] }]) }
  const names = { [SECRETS_SITE]: 'v1' }
  const owners = ownedByPublisher(SECRETS_SITE)
  try {
    // ---- 1. a normal window: the node is installed and seals ----
    const normal = await launchPhase(rig, { names, owners, env: KEYRING })
    let home = ''
    let sealed: number[] = []
    try {
      home = profileDirOf(normal) ?? ''
      await devGrant(normal, grantRequest(SECRETS_ORIGIN, manifestOf('app.orivon.integrations.private-secrets-site', 'Node page site')))
      const installed = await seam<{ outcome: string }>(normal, 'install', `${SECRETS_ORIGIN}/`, ['node'])
      expect(installed.outcome).toBe('installed')
      await grantSecrets(normal)
      expect((await seam<{ ok: boolean }>(normal, 'start', NODE_PRINCIPAL)).ok).toBe(true)
      const answer = await probe(normal, 'encrypt', SECRET)
      expect(answer.ok).toBe(true)
      sealed = Array.isArray(answer.value) ? answer.value : []
    } finally {
      await closeElectron(normal, { keepProfile: true })
    }
    const file = join(home, 'integrations', 'installed.json')
    const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
    for (const entry of record.entries) if (entry.id === `${SECRETS_ORIGIN}#node`) entry.privateWindows = true
    writeFileSync(file, JSON.stringify(record))
    const seed = join(home, 'identity', 'seed.json')
    const before = readFileSync(seed, 'utf8')

    // ---- 2. a private window lent the profile's identity: it opens, and seals nothing ----
    const lent = await launchPhase(rig, { names, owners, reuse: home, env: KEYRING, args: ['--orivon-private', `--orivon-private-identity=${seed}`] })
    try {
      await grantSecrets(lent)
      expect((await seam<{ ok: boolean }>(lent, 'start', NODE_PRINCIPAL)).ok).toBe(true)
      expect((await probe(lent, 'decrypt', sealed)).value).toEqual(SECRET)
      expect((await probe(lent, 'available')).value, 'a private copy cannot seal, so it is not available').toBe(false)
      expect((await probe(lent, 'encrypt', SECRET)).code).toBe('unavailable')
    } finally {
      await closeElectron(lent, { keepProfile: true })
    }
    expect(readFileSync(seed, 'utf8'), 'the lent identity is read and never written').toBe(before)

    // ---- 3. a private window lent nothing: its own seed is new, so it opens nothing ----
    const bare = await launchPhase(rig, { names, owners, reuse: home, env: KEYRING, args: ['--orivon-private'] })
    try {
      await grantSecrets(bare)
      expect((await seam<{ ok: boolean }>(bare, 'start', NODE_PRINCIPAL)).ok).toBe(true)
      expect((await probe(bare, 'decrypt', sealed)).code).toBe('invalid')
    } finally {
      await closeElectron(bare)
    }
  } finally {
    await rig.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)
