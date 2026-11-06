// A page's read of Gnosis Chain in the real shell, over servers that replay answers recorded once from the chain (test/fixtures/gnosis-chain, made by
// test/web3/record-gnosis-answers.test.ts). Every Gnosis server name Orivon asks is pointed at one HTTPS listener on loopback that Chromium is told to trust, so
// the light client's own build, its own fetch and the shell's own routing run as they do on the internet; only the answers are the recording's. The unchanged
// recording gives a page every function of GNOSIS_NET_0_1 with the values the chain gave. Then a server lies, one field of one answer at a time (a balance, a
// storage proof node, a log, a field of a receipt, the hash of a block, the signature of a finality update): the changed answer reaches the light client, the
// client refuses it in its own words, the page is told `unavailable` and never the changed value, and the unchanged recording passes again afterwards. The
// client's clock stands at the instant of the recording (ORIVON_TEST_GNOSIS_CLOCK_MS), so the checks that compare against the time are made and not skipped.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-gnosis-net-lying-server.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as createTlsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { selfSigned } from '../support/self-signed.js'
import { BUILD_REQUIRED, GnosisReplay, NO_BUILD, gnosisBuild, loadAnswers, serveReplay } from '../support/gnosis-replay-support.js'
import type { RecordedAnswers, ReplayServer } from '../support/gnosis-replay-support.js'
import { TAMPER_VECTORS, readRequest, tamper } from '../support/gnosis-tamper-vectors.js'
import type { ReadName } from '../support/gnosis-tamper-vectors.js'
import { GNOSIS_ENDPOINTS } from '../../src/main/verifier/endpoints.js'
import type { EthRpcReply } from '../../src/protocols/verifier-host/protocol.js'
import { hexOf, openSite, runCode } from './code-support.js'
import type { AppServer, CodeStep, StepOutcome } from './code-support.js'

const CODE = 'GNOSIS_NET_0_1'
const UNAVAILABLE = 'unavailable'
const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/
const READS: readonly ReadName[] = ['chainId', 'blockNumber', 'getBalance', 'getTransactionCount', 'getCode', 'callDecimals', 'callBalanceOf', 'getLogs', 'getTransactionReceipt']
/** The lies a page is shown in this spec: the ones the brief names, each of a different part of the proof; the unit test of the client holds the rest. */
const LIES = ['balance', 'storage-node', 'log', 'receipt-field', 'block-hash-named', 'finality-signature']

const present = gnosisBuild() !== undefined

let app: ElectronApplication
let chrome: Page
let recording: RecordedAnswers
let replay: GnosisReplay
let listener: ReplayServer
let tlsDir: string
let site: AppServer
let view: Page

const hostsOf = (urls: readonly string[]): string[] => [...new Set(urls.map((url) => new URL(url).hostname))]

beforeAll(async () => {
  recording = await loadAnswers()
  replay = new GnosisReplay(recording)
  tlsDir = mkdtempSync(join(tmpdir(), 'orivon-gnosis-tls-'))
  const names = hostsOf([...GNOSIS_ENDPOINTS.executionRpcs, GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis])
  const tls = selfSigned(tlsDir, names)
  listener = await serveReplay(() => replay, (handler) => createTlsServer({ cert: tls.cert, key: tls.key }, handler))
  const rules = `${names.map((name) => `MAP ${name} 127.0.0.1:${String(listener.port)}`).join(', ')}, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
  // The later `--host-resolver-rules` is the one in force: the names of Gnosis Chain's servers lead to the listener, every other name to nowhere.
  const launched = await launchShell({
    args: [`--host-resolver-rules=${rules}`, `--ignore-certificate-errors-spki-list=${tls.spki}`],
    env: {
      ORIVON_ETH_LIGHT_CLIENT: 'on',
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      // The test build asks no beacon server unless this says so; the checkpoint is the recording's.
      ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS: '1',
      ORIVON_TEST_GNOSIS_CLOCK_MS: String(recording.clockMs),
      ...(process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR'] === undefined ? {} : { ORIVON_GNOSIS_LIGHT_CLIENT_DIR: process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR'] })
    }
  })
  app = launched.app
  chrome = launched.chrome
  const opened = await openSite(app, chrome, 'gnosis-verified', [{ code: CODE, groups: ['read', 'broadcast'] }])
  site = opened.site
  view = opened.view
}, 180_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await site?.close()
  await listener?.close()
  if (tlsDir !== undefined) rmSync(tlsDir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Seam = { idle?: () => void, listening?: boolean, ethRpc?: (network: string, method: string, params: readonly unknown[]) => Promise<unknown> }

/** The verifier host asleep, as ten idle minutes leave it: the next read starts a new host and a new light client, which asks every server again. */
async function sleepHost (): Promise<void> {
  await app.evaluate(() => { (globalThis as unknown as { __orivonDevEthFixtures?: Seam }).__orivonDevEthFixtures?.idle?.() })
  expect(await waitFor(async () => await app.evaluate(() => (globalThis as unknown as { __orivonDevEthFixtures?: Seam }).__orivonDevEthFixtures?.listening === false), 30_000), 'the verifier host went to sleep').toBe(true)
}

/** A read asked of the verifier host as the wallet will ask it, which says why a read was refused: a page is told only that no provider can answer. */
async function hostReply (method: string, params: readonly unknown[]): Promise<EthRpcReply> {
  return await app.evaluate(async (_electron, request) => {
    const seam = (globalThis as unknown as { __orivonDevEthFixtures?: Seam }).__orivonDevEthFixtures
    if (seam?.ethRpc === undefined) throw new Error('globalThis.__orivonDevEthFixtures.ethRpc is missing: run this against the e2e build (node scripts/build-e2e.mjs)')
    return await seam.ethRpc('gnosis', request.method, request.params)
  }, { method, params }) as EthRpcReply
}

/**
 * Whether the light client's files are in this run. Without them (a build not published yet) no server is asked and no read can be answered: the run is told so, in a
 * failure when the run requires the files, and otherwise by the one thing it can prove, that a page is answered `unavailable` and never a value.
 */
async function haveBuild (): Promise<boolean> {
  if (present) return true
  if (BUILD_REQUIRED) throw new Error(NO_BUILD)
  expect(await pageRead('chainId')).toEqual({ ok: false, code: UNAVAILABLE })
  expect(replay.served, 'a server was asked without a light client to ask it').toEqual([])
  return false
}

/** What a page is told by one function, as the recording's reads ask it. */
async function pageRead (name: ReadName): Promise<StepOutcome> {
  const { fn, args } = readRequest(name, recording.reads)
  const step: CodeStep = { fn, args }
  return (await runCode(site, view, CODE, [step])).steps[0] as StepOutcome
}

it('[app:gnosis-net-0-1-reads-are-proven] a page that asks for GNOSIS_NET_0_1 reads Gnosis Chain from the light client, which checks every answer a server gives against the chain, and is told what the chain said', async () => {
  if (!(await haveBuild())) return
  const steps: CodeStep[] = READS.map((name) => { const { fn, args } = readRequest(name, recording.reads); return { fn, args } })
  const run = await runCode(site, view, CODE, steps)
  expect(run.steps, 'a function of the module was refused or absent').toEqual(run.steps.map(() => expect.objectContaining({ ok: true })))
  const value = (name: ReadName): unknown => (run.steps[READS.indexOf(name)] as { value: unknown }).value
  const told = recording.reads.expected
  expect(value('chainId')).toBe(100)
  expect(value('blockNumber')).toBe(Number(BigInt(told['blockNumber'] as string)))
  // The recording holds the host's replies in the JSON-RPC's form (an amount or a count is 0x and hexadecimal); a page is given the module's: the amount as that string, the count an integer.
  expect(told['getBalance']).toMatch(QUANTITY)
  expect(value('getBalance')).toBe(told['getBalance'])
  expect(told['getTransactionCount']).toMatch(QUANTITY)
  expect(value('getTransactionCount')).toBe(Number(BigInt(told['getTransactionCount'] as string)))
  expect(`0x${hexOf(value('getCode'))}`).toBe(told['getCode'])
  for (const name of ['callDecimals', 'callBalanceOf'] as const) {
    const answer = value(name) as { data: unknown, revert: unknown }
    expect(`0x${hexOf(answer.data)}`, name).toBe(told[name])
    expect(answer.revert, name).toBeNull()
  }
  const logs = value('getLogs') as Array<{ transactionHash: string, data: unknown }>
  expect(logs).toHaveLength((told['getLogs'] as unknown[]).length)
  expect(logs.map((log) => log.transactionHash)).toContain(recording.reads.transactionHash)
  const receipt = value('getTransactionReceipt') as { effectiveGasPrice: unknown, gasUsed: unknown, blockNumber: unknown }
  expect(receipt).toMatchObject({ transactionHash: recording.reads.transactionHash, status: 1 })
  expect(receipt.effectiveGasPrice, 'a gas price is a hexadecimal quantity').toMatch(QUANTITY)
  expect(Number.isSafeInteger(receipt.gasUsed), 'gas used is an integer').toBe(true)
  expect(Number.isSafeInteger(receipt.blockNumber), 'a block number is an integer').toBe(true)
  expect(logs.every((log) => Number.isSafeInteger((log as unknown as { logIndex: unknown }).logIndex)), 'a log index is an integer').toBe(true)
  expect(replay.missed, 'the light client asked something the recording does not hold').toEqual([])
  expect(replay.served.length, 'the page was answered without the servers being asked').toBeGreaterThan(10)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:gnosis-net-0-1-refuses-a-changed-answer] a server that changes one field of one answer is refused by the light client in its own words, the page is told unavailable and never the changed value, and the unchanged answers pass again', async () => {
  if (!(await haveBuild())) return
  const vectors = LIES.map((id) => TAMPER_VECTORS.find((one) => one.id === id)!)
  expect(vectors.map((one) => one?.id)).toEqual(LIES)
  for (const vector of vectors) {
    const { answers, served } = tamper(recording, vector)
    replay = new GnosisReplay(answers)
    await sleepHost()
    // A lie about the chain's consensus stops the client from syncing at all, so any read shows it; the others are shown by the read that needs the changed answer.
    const read: ReadName = vector.read === 'start' ? 'blockNumber' : vector.read
    const outcome = await pageRead(read)
    expect(outcome, `${vector.lie}: the page was given an answer`).toEqual({ ok: false, code: UNAVAILABLE })
    const { method, params } = readRequest(read, recording.reads)
    const reply = await hostReply(method, params)
    expect(reply.ok, `${vector.lie}: the host gave the changed answer to the wallet`).toBe(false)
    expect(reply, vector.lie).toMatchObject({ ok: false, failure: vector.read === 'start' ? UNAVAILABLE : vector.failure })
    if (!reply.ok) expect(reply.reason, vector.lie).toMatch(vector.read === 'start' ? new RegExp(`Helios failed: .*${vector.refusal.source}`) : vector.refusal)
    expect(replay.served, `${vector.lie}: the changed answer never reached the client`).toContain(served)
    expect(replay.missed, `${vector.lie}: the client asked something the recording does not hold`).toEqual([])
  }

  replay = new GnosisReplay(recording)
  await sleepHost()
  const again = await pageRead('getBalance')
  expect(again).toEqual({ ok: true, value: recording.reads.expected['getBalance'] })
  expect(replay.missed).toEqual([])
}, QA_TEST_TIMEOUT_MS * 6)
