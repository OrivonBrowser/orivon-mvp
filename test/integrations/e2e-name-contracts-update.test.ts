// What a new version of a name resolver's site does to the contracts it declared, in the real shell: a version that changes only its
// contracts is a move that asks nothing and applies nothing, so what the person accepted is still what a signing sheet reads; a version that
// also asks for more is taken after the question, its contracts are checked against the person's node first, and a contract it changed reads
// nothing on a sheet until a Web3 Score provider the person uses lists the changed declaration, while the old listing of it is no word for it.
// The sites are served from a fixture gateway at one `.eth` name, the providers are one installed integration served over TLS from loopback and
// the chain is a JSON-RPC fixture whose code and storage the test build treats as proven.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-contracts-update.test.ts
import { mkdtempSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { dispatcher, describing, FUNCTIONS, SIGNATURES } from '../../src/main/integrations/tests/name-call-world.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { selfSigned } from '../support/self-signed.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { verifierListening } from './code-support.js'
import { claimData, declaredChain, hashOf, operationFiles, PROVEN_BLOCK, rowOf, sheetOf, UNKNOWN, WORDS_FROM, linesOf } from './name-call-support.js'
import type { Held, SheetRig } from './name-call-support.js'
import { seedProviders, startProvider } from './score-providers-support.js'
import type { Provider } from './score-providers-support.js'
import type { AppServer } from './code-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const PROVIDER = 'Fixture provider'
const OWNER = `0x${'a1'.repeat(20)}`
const REGISTRY = `0x${'11'.repeat(20)}`
const SECOND = `0x${'22'.repeat(20)}`
const ENDING = '.fixturens'
const EXTRA_ENDING = '.second'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 5 + 600_000

const honest = dispatcher(SIGNATURES)
const deployed = new Map<string, Held>([[REGISTRY, { code: honest }], [SECOND, { code: honest }]])

/** The registry as the first version declares it, with its claim function alone; the second version adds the function that sets a record, and the third also brings a second contract for a second ending. */
const claimOnly = describing({ code: honest }, { address: REGISTRY, namespace: ENDING, functions: [FUNCTIONS[0]!] })
const claimAndSet = describing({ code: honest }, { address: REGISTRY, namespace: ENDING })
const extra = describing({ code: honest }, { address: SECOND, namespace: EXTRA_ENDING })

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
  readonly updated: Array<{ outcome: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], updated: [...hook.updated] } as Hook
  })
}

async function call (app: ElectronApplication, name: 'install' | 'update', argument: string): Promise<void> {
  await app.evaluate((_, [method, value]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (value: string) => void> }).__orivonDevIntegrationInstall[method as string]!(value as string)
  }, [name, argument] as const)
}

async function settled (app: ElectronApplication, list: 'outcomes' | 'updated'): Promise<string> {
  expect(await waitFor(async () => (await hookState(app))[list].length === 1, 120_000)).toBe(true)
  return (await hookState(app))[list][0]!.outcome
}

/** The functions the profile holds for each contract of the installed resolver, as the signatures they declare. */
function declaredBy (userData: string): string[] {
  const entry = readInstalledEntries(userData).find((one) => one.origin === ORIGIN)
  const declared = (entry?.declaration as { contracts?: Array<{ address: string, functions: Array<{ signature: string }> }> } | undefined)?.contracts ?? []
  return declared.map((contract) => `${contract.address}: ${contract.functions.map((fn) => fn.signature).join(', ')}`)
}

it('[app:name-resolver-declared-contracts-update-reads-nothing-until-confirmed] a version that changes only the contracts moves nothing, one the person takes brings a changed contract that reads nothing until a provider lists it, and the old listing is no word for it', async () => {
  await runPhase('name-contracts-update', async (check) => {
    const rpc = await startEthRpcFixture({ handle: declaredChain(deployed) })
    const tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-name-contracts-update-')), ['127.0.0.1'])
    const confirming = (...entries: Array<ReturnType<typeof describing>>): Record<string, string> => operationFiles([REGISTRY, SECOND], Object.fromEntries(entries.map((entry) => [entry.address, hashOf(entry)])))
    const provider: Provider = await startProvider(tls, PROVIDER, {}, confirming(claimOnly))
    const servers: AppServer[] = []
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    const phase = async (names: Record<string, string>, reuse?: string): Promise<{ app: ElectronApplication, userData: string }> => {
      const started = await launchPhase(rig!, {
        names, owners: { [SITE]: OWNER }, ...(reuse === undefined ? {} : { reuse }),
        args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
        env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_RPC: rpc.url, ORIVON_TEST_ETH_PROVEN_BLOCK: PROVEN_BLOCK },
        seed: (dir) => {
          // The one provider the person uses judges the contracts; the setting the rig writes for its own provider is left out.
          seedProviders(dir, [provider], [PROVIDER])
          return writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: {} }))
        }
      })
      app = started
      await stubNativeDialogs(started)
      expect(await verifierListening(started)).toBe(true)
      return { app: started, userData: profileOf(started) }
    }
    const sheetRig = (shell: ElectronApplication): SheetRig => ({ app: shell, chrome: findChrome(shell), servers, providers: [provider] })
    const leave = async (shell: ElectronApplication): Promise<void> => {
      await closeElectron(shell, { keepProfile: true })
      app = undefined
    }
    try {
      const sites = {
        v1: await withDeclaredTree(fixturensResolverFiles({ contracts: [claimOnly] })),
        v2: await withDeclaredTree(fixturensResolverFiles({ version: '2.0.0', contracts: [claimAndSet] })),
        v3: await withDeclaredTree(fixturensResolverFiles({ version: '3.0.0', namespaces: [ENDING, EXTRA_ENDING], contracts: [claimAndSet, extra] }))
      }
      rig = await startRig(sites, {})

      // Version 1 is added: the install checks its contract against the person's node, and the person is asked once.
      let phased = await phase({ [SITE]: 'v1' })
      await call(phased.app, 'install', `${ORIGIN}/`)
      const adding = await waitQuestion(phased.app, 90_000)
      await adding.waitForSelector('.q:not(.arming)')
      check('the question has the row for the one contract', (await readQuestion(adding)).choices.some((row) => row.startsWith('Reads calls to 1 contract on Ethereum for .fixturens names')))
      await answerQuestion(phased.app, 'Add to browser')
      const restart = await waitQuestion(phased.app, 90_000)
      await restart.waitForSelector('.q:not(.arming)')
      await answerQuestion(phased.app, 'Later')
      check('the resolver is added', await settled(phased.app, 'outcomes') === 'installed')
      check(`it holds the claim function alone (${JSON.stringify(declaredBy(phased.userData))})`, JSON.stringify(declaredBy(phased.userData)) === JSON.stringify([`${REGISTRY}: claim(bytes32)`]))
      await leave(phased.app)

      // Version 2 changes only the contracts: nothing is asked, nothing moves, and the sheet still reads by the declaration the person accepted.
      phased = await phase({ [SITE]: 'v2' }, phased.userData)
      await call(phased.app, 'update', ORIGIN)
      check('the update is no move at all', await settled(phased.app, 'updated') === 'none' && await questionGone(phased.app))
      check(`the profile holds the claim function alone still (${JSON.stringify(declaredBy(phased.userData))})`, JSON.stringify(declaredBy(phased.userData)) === JSON.stringify([`${REGISTRY}: claim(bytes32)`]))
      const accepted = await sheetOf(sheetRig(phased.app), 'accepted-claim', REGISTRY, claimData('alice'))
      check(`a call reads by it (${accepted.headline})`, accepted.headline === `Register alice${ENDING}` && rowOf(accepted, 'Described by') === `Fixture names, checked by ${PROVIDER}`)
      await leave(phased.app)

      // Version 3 asks for more, so the person takes it: the contract it changed is checked, kept, and listed by no provider.
      phased = await phase({ [SITE]: 'v3' }, phased.userData)
      await call(phased.app, 'update', ORIGIN)
      const asked = await waitQuestion(phased.app, 120_000)
      await asked.waitForSelector('.q:not(.arming)')
      const title = (await readQuestion(asked)).title
      check(`the question is about the new version (${title})`, title.startsWith('Update '))
      await answerQuestion(phased.app, 'Update')
      const later = await waitQuestion(phased.app, 90_000)
      await later.waitForSelector('.q:not(.arming)')
      await answerQuestion(phased.app, 'Later')
      check('the update is taken', await settled(phased.app, 'updated') === 'updated')
      const both = [REGISTRY, SECOND].map((address) => `${address}: claim(bytes32), setText(bytes32,string,string)`)
      check(`the profile holds both contracts, each with the function that sets a record (${JSON.stringify(declaredBy(phased.userData))})`, JSON.stringify(declaredBy(phased.userData)) === JSON.stringify(both))
      const before = linesOf(phased.app).length
      const dormant = await sheetOf(sheetRig(phased.app), 'changed-claim', REGISTRY, claimData('alice'))
      check(`the same call draws the sheet of an unknown call (${dormant.headline})`, UNKNOWN.test(dormant.headline) && rowOf(dormant, 'Described by') === undefined)
      check(`and the log says no provider confirmed it (${JSON.stringify(linesOf(phased.app).slice(before))})`, JSON.stringify(linesOf(phased.app).slice(before)) === JSON.stringify([`${WORDS_FROM} not read: unconfirmed`]))
      check('no native message box was opened', (await noNativeDialogs(phased.app)).length === 0)
      await leave(phased.app)

      // The provider lists the changed declaration, and the next run reads by it.
      for (const [path, body] of Object.entries(confirming(claimAndSet))) provider.serve(path, body)
      phased = await phase({ [SITE]: 'v3' }, phased.userData)
      const confirmed = await sheetOf(sheetRig(phased.app), 'confirmed-claim', REGISTRY, claimData('alice'))
      check(`once a provider lists it the call reads again (${confirmed.headline})`, confirmed.headline === `Register alice${ENDING}` && rowOf(confirmed, 'Described by') === `Fixture names, checked by ${PROVIDER}`)
      await leave(phased.app)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
      await rpc.close()
    }
  })
}, TEST_TIMEOUT_MS)
