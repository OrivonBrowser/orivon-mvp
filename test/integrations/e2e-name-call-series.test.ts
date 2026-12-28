// The one sheet of a series a site sends, when a step calls a contract a name-resolution integration declared: the step is read the way the same call sent alone is, in the
// installed Crypto's words, in the box that names it, with the row that names who described the call and who checked it, or as the unknown call it is with no declaration, with the danger
// when the contract's code is not the code that was checked; the steps around it are drawn as they always were. The integration is a row of the registry; the providers are two installed integrations served over TLS from
// loopback; the chain is a JSON-RPC fixture whose code and storage the test build treats as proven.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-call-series.test.ts
import { mkdir } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { dispatcher, describing, NAMESPACE, resolverOf, SIGNATURES } from '../../src/main/integrations/tests/name-call-world.js'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'
import { CHANGED, claimData, declaredChain, HELD_BY, hashOf, linesOf, operationFiles, PROVEN_BLOCK, seriesSheetOf, UNKNOWN, WORDS_FROM } from './name-call-support.js'
import type { Held, SheetRig, StepSheet } from './name-call-support.js'
import { providerRows, startProvider } from './score-providers-support.js'
import type { Provider } from './score-providers-support.js'

const FIRST = 'Fixture provider'
const SECOND = 'Second fixture provider'
const ORIGIN = 'https://demo-names.example'
const REGISTRY = `0x${'11'.repeat(20)}`
const UNLISTED = `0x${'22'.repeat(20)}`
const MOVED = `0x${'55'.repeat(20)}`
const PAYEE = `0x${'33'.repeat(20)}`

const honest = dispatcher(SIGNATURES)
const rewritten = dispatcher(SIGNATURES, [0x60, 0x01])
const deployed = new Map<string, Held>([[REGISTRY, { code: honest }], [UNLISTED, { code: honest }], [MOVED, { code: rewritten }]])

const contracts = [REGISTRY, UNLISTED, MOVED].map((address) => describing({ code: honest }, { address }))
const hashes = Object.fromEntries(contracts.map((contract) => [contract.address, hashOf(contract)]))

/** The files of a provider's `operation` subject: every contract judged at level 3, and the declarations it confirms: the registry's and the moved contract's, and not the unlisted one's. */
const filesConfirming = (): Record<string, string> => operationFiles(contracts.map((contract) => contract.address), { [REGISTRY]: hashes[REGISTRY]!, [MOVED]: hashes[MOVED]! })

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
let first: Provider
let second: Provider
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture({ handle: declaredChain(deployed) })
  const tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-name-call-series-')), ['127.0.0.1'])
  first = await startProvider(tls, FIRST, {}, filesConfirming())
  second = await startProvider(tls, SECOND, {}, filesConfirming())
  const launched = await launchShell({
    args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
    env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url, ORIVON_TEST_ETH_PROVEN_BLOCK: PROVEN_BLOCK },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      const profile = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
      for (const row of providerRows([first, second], [FIRST, SECOND])) expect(profile.install(row).ok).toBe(true)
      const declaration = resolverOf(contracts, { id: 'demo', name: 'Demo names' })
      expect(profile.install({ builtIn: false, origin: ORIGIN, declaration, declarationHash: declarationHashOf(declaration), key: NAMESPACE, installedAt: 20 }).ok).toBe(true)
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  for (const provider of [first, second]) await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const rig = (): SheetRig => ({ app, chrome, servers, providers: [first, second] })
const rowIn = (step: StepSheet | undefined, label: string): string | undefined => step?.shellRows.concat(step.payloadRows).find((row) => row.startsWith(`${label}: `))?.slice(label.length + 2)

it('[app:eth-0-1-series-step-reads-a-declared-name-call] reads the step of a series that calls a declared contract the providers confirm in the words of the Crypto it names, with who described it and who checked it, and draws the steps around it as they always were', async () => {
  const before = linesOf(app).length
  const sheet = await seriesSheetOf(rig(), 'series-declared', [
    { to: PAYEE, value: '0x16345785d8a0000', gas: 21_000 },
    { to: UNLISTED, data: claimData('alice') },
    { to: REGISTRY, data: claimData('alice') }
  ])
  expect(sheet.steps).toHaveLength(3)
  const [paid, unlisted, claim] = sheet.steps
  expect(claim?.headline).toBe('Register alice.demo')
  expect(rowIn(claim, 'Name')).toBe('alice.demo')
  expect(rowIn(claim, 'Holder now')).toBe(`${HELD_BY} (not verified)`)
  expect(claim?.caption, 'the step says whose words its box holds').toMatch(/^Said by Orivon Ethereum/)
  expect(claim?.payloadRows).toContain(`Described by: Demo names, checked by ${FIRST}, ${SECOND}`)
  expect(claim?.said).toEqual(['This name already belongs to another address'])
  expect(claim?.chips, 'a flag of the Crypto\'s is never one of the browser\'s').toEqual([])
  expect(unlisted?.headline).toMatch(UNKNOWN)
  expect(rowIn(unlisted, 'Described by')).toBeUndefined()
  expect(unlisted?.chips).toEqual([])
  expect(unlisted?.said).toEqual([])
  expect(paid?.headline).toMatch(/0\.1 ETH/)
  expect(rowIn(paid, 'Described by')).toBeUndefined()
  expect(linesOf(app).slice(before).sort()).toEqual([`${WORDS_FROM} claim-name read, code proven, by demo`, `${WORDS_FROM} not read: unconfirmed`].sort())
  const asked = rpc.calls.filter((call) => call.method === 'eth_call' && String((call.params[0] as { to?: string }).to).toLowerCase() === REGISTRY)
  expect(asked.length).toBe(1)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-series-step-reads-a-declared-name-call] draws the step to a declared contract whose code is not the code that was checked as the unknown call it is, with the danger, and reads the step beside it', async () => {
  const before = linesOf(app).length
  const sheet = await seriesSheetOf(rig(), 'series-moved', [
    { to: REGISTRY, data: claimData('bob') },
    { to: MOVED, data: claimData('alice') }
  ])
  const [read, moved] = sheet.steps
  expect(read?.headline).toBe('Register bob.demo')
  expect(read?.dangers).toEqual([])
  expect(read?.said, 'the caution of a name another address holds, and no danger of the moved step').toEqual(['This name already belongs to another address'])
  expect(moved?.headline).toMatch(UNKNOWN)
  expect(moved?.said).toEqual([CHANGED])
  expect(moved?.caption).toMatch(/^Said by Orivon Ethereum/)
  expect(rowIn(moved, 'Described by')).toBeUndefined()
  expect(linesOf(app).slice(before).sort()).toEqual([`${WORDS_FROM} claim-name read, code proven, by demo`, `${WORDS_FROM} not read: code-changed`].sort())
}, QA_TEST_TIMEOUT_MS * 2)
