// A page's read of Gnosis Chain, answered by Orivon's own light client over the real chain: live and opt-in (ORIVON_LIVE_ETH=1; CI never sets it), against the
// default Gnosis servers, so it needs the network. The files of the light client are the ones the build pins, in the directory ORIVON_GNOSIS_LIGHT_CLIENT_DIR
// names (a build not published yet) or in resources/gnosis-light-client once `npm run fetch-local-nodes` has put them there. WXDAI's `decimals()` answers 18, the
// chain id is 100, a read at a recent block is proven, and the time each function took is printed, which is what the router's rates and the Swarm node's bound on a
// chain call are sized from. The logs of a recent range of WXDAI's `Transfer` are proven present, the receipt of a transaction taken from them is proven against its
// block, and a send that cannot be valid (signed for another chain by a key that holds nothing) is refused by the chain and comes back as the module's refusal, never
// as a failure that invites a second send. A valid transaction is never sent. Needs the e2e build first.
//
//   node scripts/build-e2e.mjs && ORIVON_LIVE_ETH=1 ORIVON_GNOSIS_LIGHT_CLIENT_DIR=<directory> node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-gnosis-net-live.test.ts
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { keccak256 } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors, launchElectron, profileDirOf } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'
import { bytesOf, openSite, runCode } from '../integrations/code-support.js'
import type { AppServer, CodeStep } from '../integrations/code-support.js'

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const CODE = 'GNOSIS_NET_0_1'
/** Wrapped xDAI, the chain's best known token, and the selector of `decimals()`. */
const WXDAI = '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d'
const DECIMALS = '313ce567'
/** The Swarm node's postage stamp contract: a few events an hour, like the contracts the node scans. WXDAI above is the dense case, a transfer in nearly every block. */
const POSTAGE = '0x45a1502382541Cd610CC9068e88727426b696293'
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
/** The first read starts the client, which fetches a checkpoint and syncs: the page's own call is given until its deadline for it. */
const FIRST_READ_MS = 90_000
/** An amount of wei as the module writes it, and a hash: what a page reads on either chain. */
const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/
const HASH = /^0x[0-9a-f]{64}$/
/** What a page's `getLogs` is given (the module's deadline) plus the scheduling slack of a test run. */
const DENSE_CALL_MS = 32_000

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

describe.skipIf(!LIVE)('Gnosis Chain read through the light client, live', () => {
  beforeAll(async () => {
    const dir = process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR']
    app = await launchElectron({
      appPath: '.',
      env: {
        ORIVON_ETH_LIGHT_CLIENT: 'on',
        // The seam makes the test build ask no beacon server unless this says so; the test networks' and Gnosis Chain's checkpoints are the ones it opts in.
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
        ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS: '1',
        ...(dir === undefined ? {} : { ORIVON_GNOSIS_LIGHT_CLIENT_DIR: dir })
      }
    })
    expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
    chrome = findChrome(app)
  }, 120_000)

  afterAll(async () => {
    await app?.close().catch(() => {})
    await Promise.all(servers.map(async (server) => { await server.close() }))
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  /** The lines the main process logged about Gnosis Chain's light client, which say why a read that does not come back has not. */
  async function clientLog (): Promise<string> {
    const profile = profileDirOf(app)
    const text = profile === undefined ? '' : await readFile(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8').catch(() => '')
    return text.split('\n').slice(-60).join('\n')
  }

  /** One step, with the milliseconds it took from the page's call to its answer. */
  async function timed (site: AppServer, view: Page, step: CodeStep): Promise<{ readonly outcome: Awaited<ReturnType<typeof runCode>>['steps'][number], readonly ms: number }> {
    const started = Date.now()
    const run = await runCode(site, view, CODE, [step])
    const ms = Date.now() - started
    console.log(`[live] ${step.fn}: ${String(ms)} ms`)
    return { outcome: run.steps[0] as never, ms }
  }

  /**
   * The first read, which starts the client: the page asks and the test waits for the answer for as long as the read's deadline, since a page call of the helpers gives up after
   * thirty seconds. Resolves with what the page was answered and the milliseconds that took.
   */
  async function firstRead (site: AppServer, view: Page): Promise<{ readonly answer: { readonly ok: boolean, readonly data?: string, readonly revert?: unknown, readonly code?: string, readonly message?: string }, readonly ms: number }> {
    const started = Date.now()
    await pageCall(site, view, (asked: string, to: string, data: number[]) => {
      const slot = window as unknown as Record<string, unknown>
      const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Promise<{ data: Uint8Array | null, revert: unknown }>> | null> } }).orivon
      void (async () => {
        try {
          const handle = await orivon.use(asked)
          const reply = await handle?.['call']?.({ to, data: Uint8Array.from(data) })
          const bytes = reply?.data
          slot['__gnosisFirst'] = { ok: true, data: bytes === null || bytes === undefined ? undefined : Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''), revert: reply?.revert ?? null }
        } catch (error) {
          slot['__gnosisFirst'] = { ok: false, code: (error as { code?: string }).code, message: (error as { message?: string }).message }
        }
      })()
      return true
    }, CODE, WXDAI, [...Buffer.from(DECIMALS, 'hex')])
    await view.waitForFunction(() => (window as unknown as Record<string, unknown>)['__gnosisFirst'] !== undefined, undefined, { timeout: FIRST_READ_MS, polling: 200 })
    const answer = await view.evaluate(() => (window as unknown as Record<string, unknown>)['__gnosisFirst']) as { ok: boolean, data?: string, revert?: unknown, code?: string, message?: string }
    return { answer, ms: Date.now() - started }
  }

  /**
   * One call that may take longer than the thirty seconds a page call of the helpers waits: the page asks, the test waits up to `waitMs` for the answer. `slot` names where the page
   * keeps it. The count is the length of a list answer.
   */
  async function longCall (site: AppServer, view: Page, fn: string, argument: unknown, slot: string, waitMs: number): Promise<{ readonly ok: boolean, readonly code?: string | undefined, readonly message?: string | undefined, readonly count?: number | undefined, readonly ms: number }> {
    const started = Date.now()
    await pageCall(site, view, (asked: string, name: string, given: unknown, where: string) => {
      const slots = window as unknown as Record<string, unknown>
      const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> } }).orivon
      void (async () => {
        try {
          const handle = await orivon.use(asked)
          const reply = await handle?.[name]?.(given)
          slots[where] = { ok: true, count: Array.isArray(reply) ? reply.length : undefined }
        } catch (error) {
          slots[where] = { ok: false, code: (error as { code?: string }).code, message: (error as { message?: string }).message }
        }
      })()
      return true
    }, CODE, fn, argument, slot)
    await view.waitForFunction((where: string) => (window as unknown as Record<string, unknown>)[where] !== undefined, slot, { timeout: waitMs, polling: 200 })
    const answer = await view.evaluate((where: string) => (window as unknown as Record<string, unknown>)[where], slot) as { ok: boolean, code?: string, message?: string, count?: number }
    return { ...answer, ms: Date.now() - started }
  }

  it('answers WXDAI\'s decimals() with 18, from the light client', async () => {
    const { site, view } = await openSite(app, chrome, 'gnosis-live', [{ code: CODE, groups: ['read', 'broadcast'] }])
    servers.push(site)
    const first = await firstRead(site, view).catch(async (error: unknown) => {
      const settings = await openSettings(app, chrome, '/web3')
      console.log(`[live] the first read did not come back. Settings says: ${(await settings.locator('#row-web3-gnosis-state').textContent().catch(() => null)) ?? '(no row)'}\n${await clientLog()}`)
      throw error
    })
    console.log(`[live] the first read, which starts the client and waits for its sync: ${String(first.ms)} ms`)
    console.log(`[live] the client's log:\n${await clientLog()}`)
    expect(first.answer).toMatchObject({ ok: true, revert: null })
    expect(BigInt(`0x${first.answer.data ?? ''}`)).toBe(18n)
    expect(first.ms).toBeLessThan(FIRST_READ_MS)
  }, FIRST_READ_MS + 60_000)

  it('proves the logs of a recent range and the receipt of a transaction in them, and refuses a send that cannot be valid, and times each', async () => {
    const { site, view } = await openSite(app, chrome, 'gnosis-live-proofs', [{ code: CODE, groups: ['read', 'broadcast'] }])
    servers.push(site)
    const head = ((await runCode(site, view, CODE, [{ fn: 'blockNumber' }])).steps[0] as { value: number }).value
    const from = head - 40

    const logs = await timed(site, view, { fn: 'getLogs', args: [{ fromBlock: `0x${from.toString(16)}`, toBlock: `0x${head.toString(16)}`, address: [WXDAI], topics: [TRANSFER] }] })
    expect(logs.outcome).toMatchObject({ ok: true })
    const list = (logs.outcome as { value: Array<{ address: string, blockNumber: number, transactionHash: string, logIndex: number, topics: string[] }> }).value
    expect(list.length, 'a token with a transfer in nearly every block has logs in forty blocks').toBeGreaterThan(0)
    for (const log of list) {
      expect(log.address.toLowerCase()).toBe(WXDAI)
      expect(log.blockNumber).toBeGreaterThanOrEqual(from)
      expect(log.blockNumber).toBeLessThanOrEqual(head)
    }

    // The receipt of a transaction taken from those logs: the newest one, in the block the log says.
    const chosen = list[list.length - 1]!
    const receipt = await timed(site, view, { fn: 'getTransactionReceipt', args: [chosen.transactionHash] })
    expect(receipt.outcome).toMatchObject({ ok: true, value: { transactionHash: chosen.transactionHash, blockNumber: chosen.blockNumber } })
    // The forms of the module: an amount of wei a hexadecimal string, gas and block numbers integers, hashes 0x and hexadecimal.
    const told = (receipt.outcome as { value: { blockHash: string, gasUsed: number, effectiveGasPrice: string, logs: Array<{ logIndex: number, blockNumber: number, transactionHash: string, topics: string[] }> } }).value
    expect(told.effectiveGasPrice, 'a gas price is a hexadecimal quantity').toMatch(QUANTITY)
    expect(Number.isSafeInteger(told.gasUsed), 'gas used is an integer').toBe(true)
    expect(told.blockHash).toMatch(HASH)
    expect(told.logs.length).toBeGreaterThan(0)
    for (const log of [...told.logs, ...list]) {
      expect(Number.isSafeInteger(log.logIndex), 'a log index is an integer').toBe(true)
      expect(Number.isSafeInteger(log.blockNumber), 'a block number is an integer').toBe(true)
      expect(log.transactionHash).toMatch(HASH)
      for (const topic of log.topics) expect(topic).toMatch(HASH)
    }

    // A transaction signed for Ethereum by a key made now, which holds nothing on any chain: Gnosis Chain's servers refuse it for both reasons. It is sent to one server, once, and the
    // refusal is the module's `invalid`: a failure that said `timeout` or `unavailable` would tell a page it may send the same bytes again.
    const sender = privateKeyToAccount(generatePrivateKey())
    const raw = await sender.signTransaction({ type: 'legacy', chainId: 1, nonce: 0, gas: 21_000n, gasPrice: 1_000_000_000n, to: '0x000000000000000000000000000000000000dEaD', value: 0n })
    const sentAt = Date.now()
    const sent = await timed(site, view, { fn: 'sendRawTransaction', args: [bytesOf(Buffer.from(raw.slice(2), 'hex'))] })
    expect(sent.outcome, `the refusal of a transaction that cannot be valid (${String(Date.now() - sentAt)} ms)`).toEqual({ ok: false, code: 'invalid' })
    // A receipt is proven present by its block's receipts root; the client has no proof that a transaction is absent, so for the refused one a page is told no provider can answer and is never given a receipt.
    const after = await runCode(site, view, CODE, [{ fn: 'getTransactionReceipt', args: [keccak256(raw)] }])
    expect(after.steps, 'a receipt was given for the refused transaction').toEqual([{ ok: false, code: 'unavailable' }])
    console.log(`[live] times: ${JSON.stringify({ getLogs40: { logs: list.length, ms: logs.ms }, getTransactionReceipt: { ms: receipt.ms }, sendRawTransactionRefused: { ms: sent.ms } })}`)
  }, 240_000)

  // Last: a dense window is the longest read of the module.
  it('answers the other reads of the module, and times each', async () => {
    const { site, view } = await openSite(app, chrome, 'gnosis-live-reads', [{ code: CODE, groups: ['read', 'broadcast'] }])
    servers.push(site)
    const steps: CodeStep[] = [
      { fn: 'chainId' },
      { fn: 'blockNumber' },
      { fn: 'getBalance', args: [WXDAI] },
      { fn: 'getTransactionCount', args: [WXDAI] },
      { fn: 'getCode', args: [WXDAI] },
      { fn: 'call', args: [{ to: WXDAI, data: bytesOf(DECIMALS) }] }
    ]
    const results: Record<string, { ok: boolean, ms: number }> = {}
    const values: Record<string, unknown> = {}
    for (const step of steps) {
      const { outcome, ms } = await timed(site, view, step)
      results[step.fn] = { ok: outcome.ok, ms }
      expect(outcome, step.fn).toMatchObject({ ok: true })
      values[step.fn] = (outcome as { value?: unknown }).value
    }
    // The forms of the module, which a page reading Ethereum is also given: a balance is a hexadecimal string, a count and a block number integers.
    expect(values['getBalance'], 'a balance is a hexadecimal quantity').toMatch(QUANTITY)
    expect(Number.isSafeInteger(values['getTransactionCount']), 'a transaction count is an integer').toBe(true)
    expect(Number.isSafeInteger(values['blockNumber']), 'a block number is an integer').toBe(true)
    const chainId = await runCode(site, view, CODE, [{ fn: 'chainId' }])
    expect(chainId.steps).toEqual([{ ok: true, value: 100 }])
    const block = (await runCode(site, view, CODE, [{ fn: 'blockNumber' }])).steps[0] as { ok: true, value: number }
    expect(block.value).toBeGreaterThan(30_000_000)

    // A log query over a few blocks of the token is proven present, one over more than 1024 blocks is refused as a limit.
    const head = block.value
    const logs = await timed(site, view, { fn: 'getLogs', args: [{ fromBlock: `0x${(head - 40).toString(16)}`, toBlock: `0x${head.toString(16)}`, address: [WXDAI], topics: [TRANSFER] }] })
    expect(logs.outcome).toMatchObject({ ok: true })
    const wide = await runCode(site, view, CODE, [{ fn: 'getLogs', args: [{ fromBlock: `0x${(head - 2000).toString(16)}`, toBlock: `0x${head.toString(16)}` }] }])
    expect(wide.steps).toEqual([{ ok: false, code: 'limit' }])

    // The widest window the module allows, which is what the Swarm node asks for when it reads a long history: its time is what the node's bound on a chain call is set from.
    // A sparse filter (the contracts the node scans) and a dense one (a token with a transfer in nearly every block, whose receipts the client has to fetch and prove one by one).
    const widest = (head - 1023).toString(16)
    const sparse = await longCall(site, view, 'getLogs', { fromBlock: `0x${widest}`, toBlock: `0x${head.toString(16)}`, address: [POSTAGE] }, '__gnosisSparse', 120_000)
    console.log(`[live] getLogs over 1024 blocks, a sparse filter: ${JSON.stringify(sparse)}`)
    expect(sparse.ok, 'a window of 1024 blocks over a quiet contract is answered').toBe(true)
    const dense = await longCall(site, view, 'getLogs', { fromBlock: `0x${widest}`, toBlock: `0x${head.toString(16)}`, address: [WXDAI], topics: [TRANSFER] }, '__gnosisDense', 60_000)
    console.log(`[live] getLogs over 1024 blocks, a dense filter: ${JSON.stringify(dense)}`)
    // The page is answered within the call's own thirty seconds, either with the logs or with words that say what to do: never a bare timeout.
    expect(dense.ms, 'the dense range was answered, or refused in words, inside the call\'s time').toBeLessThan(DENSE_CALL_MS)
    if (!dense.ok) {
      expect(dense.code, 'a range that cannot be checked in time is a limit').toBe('limit')
      expect(dense.message).toContain('ask a smaller range of blocks')
    }
    // Following the words: a smaller range of the same filter is answered.
    const smaller = await longCall(site, view, 'getLogs', { fromBlock: `0x${(head - 63).toString(16)}`, toBlock: `0x${head.toString(16)}`, address: [WXDAI], topics: [TRANSFER] }, '__gnosisDenseSmaller', 60_000)
    console.log(`[live] getLogs over 64 blocks, the dense filter: ${JSON.stringify(smaller)}`)
    expect(smaller.ok, 'a range of 64 blocks of the dense filter is answered').toBe(true)
    expect(smaller.ms, 'a range of 64 blocks is answered inside the call\'s time').toBeLessThan(DENSE_CALL_MS)
    console.log(`[live] times: ${JSON.stringify({ ...results, getLogs40: { ok: true, ms: logs.ms }, getLogs1024Sparse: sparse, getLogs1024Dense: dense, getLogs64Dense: smaller })}`)
  }, 420_000)
})
