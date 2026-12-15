// A page's read of Gnosis Chain in the real shell, over servers that replay answers recorded once from the chain (test/fixtures/gnosis-chain, made by
// src/packages/helios/e2e/record-gnosis-answers.test.ts). Every Gnosis server name Orivon asks is dialled, through the seam of the integrations' own sockets
// (ORIVON_TEST_INTEGRATION_SERVERS), at one HTTPS listener on loopback whose certificate the shell's sockets trust, so the Helios package's page, its light client's own build, its
// own fetch and the shell's own routing and handshake run as they do on the internet; only the answers are the recording's. The unchanged
// recording gives a page every function of GNOSIS_NET_0_1 with the values the chain gave. Then a server lies, one field of one answer at a time (a balance, a
// storage proof node, a log, a field of a receipt, the hash of a block, the signature of a finality update): the changed answer reaches the light client, the
// client refuses it in its own words, the page is told `unavailable` and never the changed value, and the unchanged recording passes again afterwards. The
// client's clock stands at the instant of the recording (lent to the page as its test value), so the checks that compare against the time are made and not skipped. A page is told
// only that no provider can answer; the reason the client gave is read from the Helios page itself, through the host seam, which is how the changed answer is shown to have been refused.
// The report the person would send, made after the first reads, states Gnosis Chain's servers as counts and closed words (Orivon's servers chosen, how many attempts were made and how
// many failed, the last failure's word) and holds no name or address of a server; beside them it states Ethereum's servers in the same words, as not started, since no read asked its client.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-gnosis-net-lying-server.test.ts
import { createServer as createTlsServer } from 'node:https'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { readReportPreview } from '../../../../test/support/report-preview.js'
import { HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { serverIdentity } from '../../../../test/support/integration-servers.js'
import type { ServerIdentity } from '../../../../test/support/integration-servers.js'
import { GnosisReplay, loadAnswers, serveReplay } from '../../../../test/support/gnosis-replay-support.js'
import type { RecordedAnswers, ReplayServer } from '../../../../test/support/gnosis-replay-support.js'
import { TAMPER_VECTORS, readRequest, tamper } from '../../../../test/support/gnosis-tamper-vectors.js'
import type { ReadName } from '../../../../test/support/gnosis-tamper-vectors.js'
import { ETHEREUM_ENDPOINTS, GNOSIS_ENDPOINTS } from '../integration/endpoints.js'
import { FIRST_PIECE_BLOCKS } from '../integration/log-reads.js'
import type { EthRpcReply } from '../integration/eth-rpc.js'
import { LOG_RANGE_WORDS } from '../../../main/standards/page-words.js'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { seamRaw } from '../../../../test/integrations/channel-support.js'
import { READ_GLOBAL, TEST_VALUE_NAME } from '../integration/test-seam.js'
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

const HELIOS_PRINCIPAL = integrationPrincipal('https://helios.orivon.eth', 'helios') as string
/** The address of every server Orivon asks for Gnosis Chain: none of them, and none of their names, may be in a report. */
const SERVER_URLS: readonly string[] = [...GNOSIS_ENDPOINTS.executionRpcs, GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis]
/** The address of every server Orivon asks for Ethereum: the report states Ethereum's servers too, and holds none of these either. Never dialled here: the replay answers Gnosis Chain's names only. */
const ETHEREUM_URLS: readonly string[] = [...ETHEREUM_ENDPOINTS.executionRpcs, ETHEREUM_ENDPOINTS.consensusRpc, ...ETHEREUM_ENDPOINTS.checkpointBeaconApis]
const LAST_WORDS = ['none', 'no-answer', 'unreachable', 'rate-limited', 'server-error', 'refused', 'not-rpc', 'rpc-error', 'other']

interface ServersReported { readonly choice: string, readonly own: number, readonly beacon: number, readonly tried: number, readonly failed: number, readonly last: string }
interface ReportRead { readonly description?: string, readonly diagnostics?: { readonly packages?: { readonly helios?: { readonly ethereumServers?: ServersReported, readonly gnosisServers?: ServersReported } } } }

let app: ElectronApplication
let chrome: Page
let recording: RecordedAnswers
let replay: GnosisReplay
let listener: ReplayServer
let identity: ServerIdentity
let site: AppServer
let view: Page

const hostsOf = (urls: readonly string[]): string[] => [...new Set(urls.map((url) => new URL(url).hostname))]

beforeAll(async () => {
  recording = await loadAnswers()
  replay = new GnosisReplay(recording)
  const names = hostsOf(SERVER_URLS)
  identity = serverIdentity(names)
  listener = await serveReplay(() => replay, (handler) => createTlsServer({ cert: identity.cert, key: identity.key }, handler))
  // Each name the package's page may dial is dialled at the listener, under its own name: the handshake and the certificate check are the real ones.
  const launched = await launchShell({
    args: [HERMETIC_RESOLVER],
    env: {
      ORIVON_ETH_LIGHT_CLIENT: 'on',
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...identity.env(Object.fromEntries(names.map((name) => [`${name}:443`, listener.port]))),
      // The page's client reads the instant of the recording as the time, so the checks that compare against it are made.
      ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: JSON.stringify({ gnosisClockMs: recording.clockMs }) })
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
  identity?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The Helios page's host asleep, as ten idle minutes leave it: the next read starts a new host and a new light client, which asks every server again. */
async function sleepHost (): Promise<void> {
  await seamRaw(app, 'sleep', HELIOS_PRINCIPAL)
  expect(await waitFor(async () => !(await seamRaw<string[]>(app, 'live')).includes(HELIOS_PRINCIPAL), 30_000), 'the Helios page\'s host went to sleep').toBe(true)
}

/** A read asked of the Helios page's client as the router asks it, which says why a read was refused: a page is told only that no provider can answer. */
async function hostReply (method: string, params: readonly unknown[]): Promise<EthRpcReply> {
  return await seamRaw<EthRpcReply>(app, 'call', HELIOS_PRINCIPAL, READ_GLOBAL, { method, params })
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

/** The report page, opened anew from the chrome: a report is the browser as it stands when its page opens, so each look at it begins by closing the page that was open. */
async function openReportPage (): Promise<Page> {
  const open = (): Page | undefined => app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  for (let stale = open(); stale !== undefined; stale = open()) await stale.close()
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => open() !== undefined), 'orivon://report did not open').toBe(true)
  const page = open() as Page
  await page.waitForSelector('#report-what')
  return page
}

/**
 * The report the person would send now, looked at again until it states an attempt at a server: the page tells its package what changed at most once a second, so a report opened in the
 * same moment as the reads is made before the first word of them arrives.
 */
async function reportOfServers (): Promise<{ readonly text: string, readonly servers: ServersReported | undefined, readonly ethereum: ServersReported | undefined, readonly section: readonly string[] }> {
  const what = 'The servers of Gnosis Chain'
  let read: { text: string, report: ReportRead | undefined } = { text: '', report: undefined }
  const counted = await waitFor(async () => {
    const page = await openReportPage()
    await page.fill('#report-what', what)
    if (!await waitFor(async () => { read = await readReportPreview<ReportRead>(page); return read.report?.description === what }, 15_000)) return false
    return (read.report?.diagnostics?.packages?.helios?.gnosisServers?.tried ?? 0) > 0
  }, 45_000)
  expect(counted, `the report never stated an attempt at a server; its packages read ${JSON.stringify(read.report?.diagnostics?.packages ?? null).slice(0, 700)}`).toBe(true)
  const helios = read.report?.diagnostics?.packages?.helios
  return { text: read.text, servers: helios?.gnosisServers, ethereum: helios?.ethereumServers, section: Object.keys(helios ?? {}) }
}

/** What a page is told by one function, as the recording's reads ask it. */
async function pageRead (name: ReadName): Promise<StepOutcome> {
  const { fn, args } = readRequest(name, recording.reads)
  const step: CodeStep = { fn, args }
  return (await runCode(site, view, CODE, [step])).steps[0] as StepOutcome
}

it('[app:gnosis-net-0-1-reads-are-proven] a page that asks for GNOSIS_NET_0_1 reads Gnosis Chain from the light client, which checks every answer a server gives against the chain, and is told what the chain said', async () => {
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

it('the report states Gnosis Chain\'s servers after the client has read them: Orivon\'s servers chosen, the attempts made and failed, the last failure\'s word, and no name or address of a server; Ethereum\'s are stated in the same words as not started', async () => {
  const { text, servers, ethereum, section } = await reportOfServers()
  expect(section, 'the section states the reads of logs, each chain\'s servers and the carry of the earlier switch').toEqual(['logReads', 'ethereumServers', 'gnosisServers', 'carry'])
  // No read in this spec asks Ethereum's client, which starts at its first call: the section says no client has started and counts no attempt.
  expect(ethereum, 'the section states Ethereum\'s servers').toEqual({ choice: 'unknown', own: 0, beacon: 0, tried: 0, failed: 0, last: 'none' })
  expect(servers, 'the section states the servers').toBeDefined()
  expect(Object.keys(servers as ServersReported)).toEqual(['choice', 'own', 'beacon', 'tried', 'failed', 'last'])
  expect(servers).toMatchObject({ choice: 'orivon', own: 0, beacon: 0 })
  expect((servers as ServersReported).tried, 'the client asked an execution server').toBeGreaterThan(0)
  expect((servers as ServersReported).failed).toBeLessThanOrEqual((servers as ServersReported).tried)
  expect(LAST_WORDS).toContain((servers as ServersReported).last)
  for (const url of [...SERVER_URLS, ...ETHEREUM_URLS]) expect(text, url).not.toContain(url)
  for (const name of hostsOf([...SERVER_URLS, ...ETHEREUM_URLS])) expect(text, name).not.toContain(name)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:gnosis-net-0-1-refuses-a-changed-answer] a server that changes one field of one answer is refused by the light client in its own words, the page is told unavailable and never the changed value, and the unchanged answers pass again', async () => {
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
