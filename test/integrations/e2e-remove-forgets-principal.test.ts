// Removing an integration forgets what its principal holds. A site offers a node and a resolver, each declaring `fs`, `secrets` (and the node
// `tcp.connect`). Both are installed and run, each stores a token in its host and the node's folder, the resolver's folder and the site's own
// folder each hold a file, and the Wallet System's connections file holds a record for the node, the resolver and the site. The node is removed: its host
// ends, its files folder is gone, its connection record is gone, its storage is cleared and its row is unlisted, while the resolver (a sibling
// declaration of the same site) keeps its grants, its storage, its folder and its connection record, and so does the site. The node is
// added again: the question is asked again, a cancelled question leaves it with nothing, and once it is answered the node holds exactly what it
// declared, finds its folder and its storage empty, and opens what it sealed before (a secret is derived from the profile and the principal, so
// the same declaration reads its own again, as a forgotten site's does).
//
// The host gives a page no `fs` member, so the spec puts a file where `orivon.fs` would, in the folder named by the principal's hash
// (`appDataRoot`). The connection records are written into the profile before the launch, which the harness's `seed` allows. What an installed
// integration may use of an Account is not covered here: installing an integration ends every Account (specific) grant of its principal and nothing
// gives an installed one a new grant, so no such grant can be seeded; `remove-forgets-principal.test.ts` covers it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-remove-forgets-principal.test.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { appDataRoot } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { CapabilityKind, Integration } from '../../src/contracts/index.js'
import { offerCapability } from '../../src/main/consent/capability-row.js'
import { principalManifest } from '../../src/main/integrations/principal-manifest.js'
import type { RemoveResult } from '../../src/main/integrations/remove-integration.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { NODE_CAPABILITIES, removalSiteFiles } from '../apps/integrations/removal-site/site.mjs'
import { seam } from './channel-support.js'

const SITE = 'removalnode.eth'
const ORIGIN = `https://${SITE}`
const NODE = integrationPrincipal(ORIGIN, 'node') ?? ''
const SIBLING = integrationPrincipal(ORIGIN, 'resolver') ?? ''
/** A record of the Wallet System's connections file: how the caller `principal` came to be connected to a code. */
const RECORD = (principal: string): string => JSON.stringify({ principal, code: 'ETH_0_1', connectedAt: 1, how: 'asked', switchedOff: [] })
/** The callers the Wallet System's connections file holds a record for, as it is on disk now; none when it cannot be read. */
function walletRecords (userData: string): string[] {
  try {
    return (JSON.parse(readFileSync(join(userData, 'wallet', 'connections.json'), 'utf8')) as { records: Array<{ principal: string }> }).records.map((record) => record.principal).sort()
  } catch {
    return []
  }
}
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Hook { readonly outcomes: Array<{ outcome: string }>, readonly removals: RemoveResult[] }
interface Started { readonly ok: boolean, readonly reason?: string, readonly detail?: string }
interface Secret { readonly ok: boolean, readonly code?: string, readonly value?: unknown }

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

/** Starts an install of what the site offers for `ids`; its outcome is appended to the hook's `outcomes` once the question is answered. */
async function startInstall (app: ElectronApplication, ids: readonly string[]): Promise<void> {
  await app.evaluate((_, [url, wanted]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string, ids: string[]) => void } }).__orivonDevIntegrationInstall.install(url as string, wanted as string[])
  }, [`${ORIGIN}/`, ids] as const)
}

/** Removes the integration `id` through the hook and returns how it ended. */
async function remove (app: ElectronApplication, id: string): Promise<RemoveResult | undefined> {
  const before = (await hookState(app)).removals.length
  await app.evaluate((_, removing) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(removing) }, id)
  const done = await waitFor(async () => (await hookState(app)).removals.length > before, 120_000)
  return done ? (await hookState(app)).removals[before] : undefined
}

/** What a site is asked for `kind` over `capabilities`: the words the row of the install question must carry. */
function wordsOf (kind: CapabilityKind): string | undefined {
  const declaration = { type: 'network-node', id: 'node', name: 'Bitcoin node', codes: [], capabilities: NODE_CAPABILITIES } as unknown as Integration
  return offerCapability(principalManifest(declaration, '1.0.0'), kind)?.message
}

const call = async <T>(app: ElectronApplication, principal: string, name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', principal, name, argument)
const live = async (app: ElectronApplication): Promise<string[]> => await seam<string[]>(app, 'live')

/** Puts a file where `orivon.fs` would keep one for `key`: the host gives a page no `fs` member to write it with. */
function writeFileFor (userData: string, key: string): string {
  const folder = join(appDataRoot(userData, key), 'files')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'note.txt'), `kept for ${key}`)
  return folder
}

it('[app:removing-an-integration-forgets-its-principal] removing an integration deletes its files folder and clears its host\'s storage and its grants, a sibling declaration and the site keep theirs, and adding it again asks again and finds it empty', async () => {
  await runPhase('remove-forgets-principal', async (check) => {
    const rig = await startRig({ v1: await withDeclaredTree(removalSiteFiles()) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, {
        names: { [SITE]: 'v1' },
        owners: ownedByPublisher(SITE),
        // The node seals a secret, which needs a keyring: the test build's stand-in, so a computer with no OS keyring runs the spec as one with it.
        env: { ORIVON_TEST_PASSWORD_KEYRING: '1' },
        seed: async (dir) => {
          mkdirSync(join(dir, 'wallet'), { recursive: true })
          writeFileSync(join(dir, 'wallet', 'connections.json'), `{"version":1,"records":[${[NODE, SIBLING, ORIGIN].map(RECORD).join(',')}]}`)
        }
      })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      check('the Wallet System holds a connection for the node, the resolver and the site', [NODE, SIBLING, ORIGIN].every((principal) => walletRecords(userData).includes(principal)))

      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
      if (installed.outcome !== 'installed') throw new Error(`the integrations were not installed: ${JSON.stringify(installed)}`)
      for (const principal of [NODE, SIBLING]) {
        const started = await seam<Started>(app, 'start', principal)
        if (!started.ok) throw new Error(`the host of ${principal} did not start: ${JSON.stringify(started)}`)
      }
      const sealed = await call<Secret>(app, NODE, 'probeSecrets', { op: 'encrypt', bytes: [1, 2, 3, 4] })
      check(`the node seals a secret under what it was granted (${JSON.stringify(sealed)})`, sealed.ok && Array.isArray(sealed.value))
      check('and keeps a token in its host\'s storage, as its sibling does in its own', await call<string>(app, NODE, 'probeStore', 'node-token') === 'node-token' && await call<string>(app, SIBLING, 'probeStore', 'sibling-token') === 'sibling-token')
      const folders = { node: writeFileFor(userData, NODE), sibling: writeFileFor(userData, SIBLING), site: writeFileFor(userData, ORIGIN) }
      check('the node, the resolver and the site each hold a file in a folder of their own', Object.values(folders).every((folder) => existsSync(join(folder, 'note.txt'))) && new Set(Object.values(folders)).size === 3)

      const removed = await remove(app, `${ORIGIN}#node`)
      check(`the node is removed (${JSON.stringify(removed)})`, removed?.ok === true)
      check('with nothing left that the result says may remain', removed?.ok === true && removed.keptFilesRemain === undefined && removed.folderRemains === undefined)
      check('its host has ended and the sibling\'s still runs', await waitFor(async () => !(await live(app!)).includes(NODE), 30_000) && (await live(app)).includes(SIBLING))
      check('its files folder is deleted, and the resolver\'s and the site\'s stay', !existsSync(appDataRoot(userData, NODE)) && existsSync(join(folders.sibling, 'note.txt')) && existsSync(join(folders.site, 'note.txt')))
      check('its connection in the Wallet System is forgotten, and the resolver\'s and the site\'s stay', await waitFor(async () => !walletRecords(userData).includes(NODE), 30_000) && walletRecords(userData).includes(SIBLING) && walletRecords(userData).includes(ORIGIN))
      const secretOfSibling = await call<Secret>(app, SIBLING, 'probeSecrets', { op: 'available' })
      check(`the resolver keeps its grants: it still reaches its secrets (${JSON.stringify(secretOfSibling)}) and its storage`, secretOfSibling.ok && secretOfSibling.value === true && await call<string | null>(app, SIBLING, 'probeStore') === 'sibling-token')
      check('and the removed node has no host to start', !(await seam<Started>(app, 'start', NODE)).ok)

      // Added again: asked again, and nothing is held until the answer.
      await startInstall(app, ['node'])
      const asking = await waitQuestion(app, 120_000)
      await asking.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(asking)
      for (const kind of ['fs', 'secrets', 'tcp.connect'] as const) {
        const words = wordsOf(kind)
        check(`the question asks the row of ${kind} again, in a site's words (${String(words)})`, words !== undefined && asked.choices.filter((choice) => choice === words).length === 1)
      }
      await answerQuestion(app, 'Cancel')
      expect(await waitFor(async () => (await hookState(app!)).outcomes.length === 1, 90_000)).toBe(true)
      check('a cancelled question adds nothing', (await hookState(app)).outcomes[0]?.outcome === 'cancelled')
      check('and the node holds nothing: there is no host to start', !(await seam<Started>(app, 'start', NODE)).ok && !existsSync(appDataRoot(userData, NODE)))

      await startInstall(app, ['node'])
      await waitQuestion(app, 120_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await hookState(app!)).outcomes.length === 2, 90_000)).toBe(true)
      check('answered, the node is installed again', (await hookState(app)).outcomes[1]?.outcome === 'installed')
      const restarted = await seam<Started>(app, 'start', NODE)
      if (!restarted.ok) throw new Error(`the host did not start again: ${JSON.stringify(restarted)}`)
      check('its host finds none of the storage the first one kept', await call<string | null>(app, NODE, 'probeStore') === null)
      check('nor a folder: nothing it left is there', !existsSync(appDataRoot(userData, NODE)))
      check('and no connection of the Wallet System came back with it', !walletRecords(userData).includes(NODE) && walletRecords(userData).includes(SIBLING))
      const opened = await call<Secret>(app, NODE, 'probeSecrets', { op: 'decrypt', bytes: sealed.value })
      check(`it holds the secrets grant it answered for, and opens what it sealed before (${JSON.stringify(opened)})`, opened.ok && JSON.stringify(opened.value) === JSON.stringify([1, 2, 3, 4]))
      check('while the sibling still has its storage and its folder', await call<string | null>(app, SIBLING, 'probeStore') === 'sibling-token' && existsSync(join(folders.sibling, 'note.txt')) && existsSync(join(folders.site, 'note.txt')))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
