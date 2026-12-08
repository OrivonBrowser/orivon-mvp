// A page's read of Gnosis Chain in the real shell, over servers that replay answers recorded once from the chain (test/fixtures/gnosis-chain, made by
// test/web3/record-gnosis-answers.test.ts). Every Gnosis server name Orivon asks is pointed at one HTTPS listener on loopback that Chromium is told to trust, so
// the light client's own build, its own fetch and the shell's own routing run as they do on the internet; only the answers are the recording's. The unchanged
// recording gives a page every function of GNOSIS_NET_0_1 with the values the chain gave. Then a server lies, one field of one answer at a time (a balance, a
// storage proof node, a log, a field of a receipt, the hash of a block, the signature of a finality update): the changed answer reaches the light client, the
// client refuses it in its own words, the page is told `unavailable` and never the changed value, and the unchanged recording passes again afterwards. The
// client's clock stands at the instant of the recording (ORIVON_TEST_GNOSIS_CLOCK_MS), so the checks that compare against the time are made and not skipped.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-gnosis-net-lying-server.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as createTlsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { BUILD_REQUIRED, GnosisReplay, NO_BUILD, gnosisBuild, loadAnswers, serveReplay } from '../../../../test/support/gnosis-replay-support.js'
import type { RecordedAnswers, ReplayServer } from '../../../../test/support/gnosis-replay-support.js'
import { TAMPER_VECTORS, readRequest, tamper } from '../../../../test/support/gnosis-tamper-vectors.js'
import type { ReadName } from '../../../../test/support/gnosis-tamper-vectors.js'
import { GNOSIS_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import { FIRST_PIECE_BLOCKS } from '../../../protocols/verifier-host/log-reads.js'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import { LOG_RANGE_WORDS } from '../../../main/standards/page-words.js'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { hexOf, openSite, runCode } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeStep, StepOutcome } from '../../../../test/integrations/code-support.js'

const CODE = 'GNOSIS_NET_0_1'
const UNAVAILABLE = 'unavailable'
const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/
const READS: readonly ReadName[] = ['chainId', 'blockNumber', 'getBalance', 'getTransactionCount', 'getCode', 'callDecimals', 'callBalanceOf', 'getLogs', 'getTransactionReceipt']
/** The lies a page is shown in this spec: the ones the brief names, each of a different part of the proof; the unit test of the client holds the rest. */
const LIES = ['balance', 'storage-node', 'log', 'receipt-field', 'block-hash-named', 'finality-signature']
/** The lies told in a log query that is checked in pieces: one in the first piece, one in the last, and a log added to the last. */
const SPLIT_LIES = ['split-first-piece', 'split-last-piece', 'split-added-log']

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
    if (seam?.ethRpc === undefined) throw new Error('globalThis.__orivonDevEthFixtures.ethRpc is missing: run this against the e2e build (node scripts/build/build-e2e.mjs)')
    return await seam.ethRpc('gnosis', request.method, request.params)
  }, { method, params }) as EthRpcReply
}

/**
 * Whether the light client's files are in this run. Without them (a clone whose fetch of the pinned build failed) no server is asked and no read can be answered: the run is told so, in a
 * failure when the run requires the files, and otherwise by the one thing it can prove, that a page is answered `unavailable` and never a value.
 */
async function haveBuild (): Promise<boolean> {
  if (present) return true
  if (BUILD_REQUIRED) throw new Error(NO_BUILD)
  expect(await pageRead('chainId')).toEqual({ ok: false, code: UNAVAILABLE })
  expect(replay.served, 'a server was asked without a light client to ask it').toEqual([])
  return false
}

/** The code and the message of the error a page's call is rejected with. */
async function pageError (fn: string, args: readonly unknown[]): Promise<{ readonly code: string | undefined, readonly message: string | undefined } | 'resolved'> {
  return await pageCall(site, view, async (asked: string, name: string, given: unknown[]) => {
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> } }).orivon
    try {
      await (await orivon.use(asked))?.[name]?.(...given)
      return 'resolved' as const
    } catch (error) {
      const { code, message } = error as { code?: string, message?: string }
      return { code, message }
    }
  }, CODE, fn, [...args])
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

it('[app:gnosis-net-0-1-checks-a-wide-log-range-in-pieces] a log query over more blocks than the light client is asked for at once is answered with the logs of every piece in the order of the chain, one changed or added log in any piece refuses the whole query and gives no log, and a range over the module\'s limit is refused in words that ask for a smaller range', async () => {
  if (!(await haveBuild())) return
  const told = recording.reads.expected['getLogsSplit'] as Array<{ transactionHash: string, blockNumber: string, logIndex: string }>
  const splitAt = Number(BigInt(recording.reads.splitLogFilter['fromBlock'] as string)) + FIRST_PIECE_BLOCKS
  replay = new GnosisReplay(recording)
  await sleepHost()
  const wide = (await pageRead('getLogsSplit')) as { ok: true, value: Array<{ transactionHash: string, blockNumber: number, logIndex: number }> }
  expect(wide.ok, `the wide query was answered: ${JSON.stringify(wide)}`).toBe(true)
  expect(wide.value.map((log) => [log.transactionHash, log.blockNumber, log.logIndex])).toEqual(told.map((log) => [log.transactionHash, Number(BigInt(log.blockNumber)), Number(BigInt(log.logIndex))]))
  expect(wide.value.some((log) => log.blockNumber < splitAt) && wide.value.some((log) => log.blockNumber >= splitAt), 'the answer holds logs of both pieces').toBe(true)
  const blocks = wide.value.map((log) => log.blockNumber)
  expect(blocks, 'the logs are in the order of the chain').toEqual([...blocks].sort((a, b) => a - b))
  expect(recording.reads.splitPieces.every((key) => replay.served.includes(`POST ${key}`)), 'the client asked the servers for each piece').toBe(true)
  expect(replay.missed, 'the light client asked something the recording does not hold').toEqual([])

  for (const id of SPLIT_LIES) {
    const vector = TAMPER_VECTORS.find((one) => one.id === id)!
    const read = vector.read
    if (read === 'start') throw new Error(`${id} is read from the start of the client`)
    const { answers, served } = tamper(recording, vector)
    replay = new GnosisReplay(answers)
    await sleepHost()
    expect(await pageRead(read), `${vector.lie}: the page was given an answer`).toEqual({ ok: false, code: UNAVAILABLE })
    const { method, params } = readRequest(read, recording.reads)
    const reply = await hostReply(method, params)
    expect(reply, `${vector.lie}: the host gave the logs of the pieces that were true`).toMatchObject({ ok: false, failure: vector.failure })
    expect(reply, `${vector.lie}: the host gave a result with the refusal`).not.toHaveProperty('result')
    if (!reply.ok) expect(reply.reason, vector.lie).toMatch(vector.refusal)
    expect(replay.served, `${vector.lie}: the changed answer never reached the client`).toContain(served)
    expect(replay.missed, `${vector.lie}: the client asked something the recording does not hold`).toEqual([])
  }

  // A range over the module's limit is the page's to narrow, and the words say how.
  replay = new GnosisReplay(recording)
  await sleepHost()
  const head = recording.reads.head
  const over = await pageError('getLogs', [{ fromBlock: `0x${(head - 2000).toString(16)}`, toBlock: `0x${head.toString(16)}`, address: [recording.reads.address] }])
  expect(over).toEqual({ code: 'limit', message: LOG_RANGE_WORDS })
  const again = await pageRead('getLogsSplit')
  expect(again, 'the unchanged recording passes again').toMatchObject({ ok: true })
  expect(replay.missed).toEqual([])
}, QA_TEST_TIMEOUT_MS * 6)
