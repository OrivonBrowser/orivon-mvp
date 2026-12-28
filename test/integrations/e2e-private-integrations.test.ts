// What a private window starts with of the registry of integrations: the built-in choices and the installed integrations the
// person allowed in private windows, each with the record of what they accepted and the code grants of its own principal;
// nothing of the others, and the profile it was opened from is left as it was. The process is launched as the command
// launches it (`--orivon-private`) over a profile that holds four installed integrations: one allowed, one not allowed
// that the person had active, one allowed but switched off and one not allowed that the person left idle beside an idle
// built-in. The built-in stands in only for the one the person had active.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-private-integrations.test.ts
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, afterEach, expect, it } from 'vitest'
import { nodeCodeGrantStorage } from '../../src/broker/grants/node-code-grant-storage.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Integration } from '../../src/contracts/index.js'
import { replaceActive, setState } from '../../src/integrations/registry-edit.js'
import type { NewBuiltIn, NewInstalled } from '../../src/integrations/registry-edit.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'

const ORIGIN = 'https://site.example'
const ROW = { code: 'ETH_NET_0_1_READONLY', group: 'read', grantedAt: 5, askedAtInstall: true }
const ALLOWED: Integration = { type: 'crypto', id: 'allowed', name: 'Allowed', codes: ['BTC_0_1'] }
const NOT_ALLOWED: Integration = { type: 'crypto', id: 'not-allowed', name: 'Not allowed', codes: ['XMR_0_1'] }
const SWITCHED_OFF: Integration = { type: 'crypto', id: 'switched-off', name: 'Switched off', codes: ['LTC_0_1'] }
const LEFT_IDLE: Integration = { type: 'crypto', id: 'left-idle', name: 'Left idle', codes: ['DOGE_0_1'] }
/** How long a write that must not happen is given to happen. */
const ABSENCE_SETTLE_MS = 1_500

const BUILT_INS: readonly NewBuiltIn[] = [
  { builtIn: true, id: 'builtin:wallet', type: 'crypto', key: 'BTC_0_1', name: 'WALLET', installedAt: 1 },
  { builtIn: true, id: 'builtin:spare-wallet', type: 'crypto', key: 'BTC_0_1', name: 'SPARE WALLET', installedAt: 1 },
  { builtIn: true, id: 'builtin:xmr-wallet', type: 'crypto', key: 'XMR_0_1', name: 'XMR WALLET', installedAt: 1 },
  { builtIn: true, id: 'builtin:doge-wallet', type: 'crypto', key: 'DOGE_0_1', name: 'DOGE WALLET', installedAt: 1 }
]

const installedRow = (declaration: Integration, key: string): NewInstalled =>
  ({ builtIn: false, origin: ORIGIN, declaration, declarationHash: declarationHashOf(declaration), key, installedAt: 2 })
const principalOf = (declaration: Integration): string => integrationPrincipal(ORIGIN, declaration.id) ?? ''
const codesFile = (folder: string, declaration: Integration): string => join(folder, 'grants', originHash(principalOf(declaration)), 'codes.json')

const FILES = ['builtins.json', 'installed.json', 'grants.json'] as const
const readFiles = (folder: string): Record<string, string | undefined> =>
  Object.fromEntries(FILES.map((name) => [name, existsSync(join(folder, 'integrations', name)) ? readFileSync(join(folder, 'integrations', name), 'utf8') : undefined]))

/** The profile as a person leaves it: the built-ins in their order, four installed integrations, a record and a code grant for each. */
function seed (dir: string): void {
  const profile = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  profile.seedBuiltIns(BUILT_INS)
  for (const [declaration, key] of [[ALLOWED, 'BTC_0_1'], [NOT_ALLOWED, 'XMR_0_1'], [SWITCHED_OFF, 'LTC_0_1'], [LEFT_IDLE, 'DOGE_0_1']] as const) {
    expect(profile.install(installedRow(declaration, key)).ok).toBe(true)
    nodeCodeGrantStorage(dir).write(principalOf(declaration), [ROW])
    const principal = principalOf(declaration)
    profile.grants.put({
      principal, origin: ORIGIN, declarationId: declaration.id, type: declaration.type, scope: 'browser',
      grants: [{ id: declaration.type, risk: 8, optional: false, on: true }], uses: [], providerOverrides: {}, declarationHash: declarationHashOf(declaration), grantedAt: 3
    })
  }
  expect(profile.setPrivateWindows(`${ORIGIN}#allowed`, true).ok).toBe(true)
  expect(profile.setPrivateWindows(`${ORIGIN}#switched-off`, true).ok).toBe(true)
  expect(profile.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === `${ORIGIN}#switched-off` ? { ...entry, state: 'off' as const } : entry) })).ok).toBe(true)
  expect(profile.change((entries) => replaceActive(entries, { id: `${ORIGIN}#not-allowed`, key: 'XMR_0_1' })).ok).toBe(true)
  expect(profile.change((entries) => setState(entries, { id: 'builtin:doge-wallet', key: 'DOGE_0_1' }, 'idle')).ok).toBe(true)
}

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface World { app: ElectronApplication, home: string, session: string, before: Record<string, string | undefined> }

async function launchPrivate (): Promise<World> {
  let home = ''
  let before: Record<string, string | undefined> = {}
  const { app } = await launchShell({
    args: ['--orivon-private'],
    seedProfile: async (dir: string) => { home = dir; seed(dir); before = readFiles(dir) }
  })
  cleanups.push(async () => { await closeElectron(app) })
  const session = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
  return { app, home, session, before }
}

it('starts with the integrations the person allowed, with their record and code grants, and nothing of the others', async () => {
  const { home, session, before } = await launchPrivate()
  expect(session).not.toBe(home)

  const installed = JSON.parse(readFileSync(join(session, 'integrations', 'installed.json'), 'utf8')) as { entries: Array<{ id: string }>, handBack?: unknown }
  expect(installed.entries.map((entry) => entry.id)).toEqual([`${ORIGIN}#allowed`])
  expect(installed.handBack).toEqual([{ type: 'crypto', key: 'XMR_0_1' }])
  const grants = JSON.parse(readFileSync(join(session, 'integrations', 'grants.json'), 'utf8')) as { grants: Array<{ principal: string }> }
  expect(grants.grants.map((entry) => entry.principal)).toEqual([principalOf(ALLOWED)])

  expect(existsSync(codesFile(session, ALLOWED))).toBe(true)
  expect(existsSync(codesFile(session, NOT_ALLOWED))).toBe(false)
  expect(existsSync(codesFile(session, SWITCHED_OFF))).toBe(false)
  expect(readdirSync(join(session, 'grants')).sort()).toEqual([originHash(principalOf(ALLOWED))])

  // The choices for the built-ins travel with the preferences, whole.
  expect(readFileSync(join(session, 'integrations', 'builtins.json'), 'utf8')).toBe(before['builtins.json'])
  expect(JSON.parse(before['builtins.json'] ?? '{}').entries.map((entry: { id: string }) => entry.id).sort()).toEqual(BUILT_INS.map((entry) => entry.id).sort())
}, QA_TEST_TIMEOUT_MS)

it('hands a currency to its built-in only where the installed wallet the person had active stayed behind', async () => {
  const { session } = await launchPrivate()
  const view = createIntegrationsService({ userData: session, privateSession: true, log: () => {} })
  view.seedBuiltIns(BUILT_INS)
  const active = (key: string): string[] => view.providersFor('crypto', key).map((entry) => entry.id)
  expect(active('BTC_0_1')).toEqual(['builtin:wallet'])
  expect(active('XMR_0_1')).toEqual(['builtin:xmr-wallet'])
  expect(active('DOGE_0_1')).toEqual([])
  expect(active('LTC_0_1')).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('writes nothing to the profile it was opened from, nor to its own copies', async () => {
  const { home, session, before } = await launchPrivate()
  const copied = readFiles(session)
  await delay(ABSENCE_SETTLE_MS)
  expect(readFiles(home)).toEqual(before)
  expect(readFiles(session)).toEqual(copied)
  expect(readFileSync(codesFile(home, NOT_ALLOWED), 'utf8')).toContain(ROW.code)
}, QA_TEST_TIMEOUT_MS)
