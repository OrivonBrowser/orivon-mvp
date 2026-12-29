// A call the browser asks of a hosted integration, and the calls the integration makes while it answers, over the one channel of its
// host. The page node of test/apps/integrations/node-pages/eth/ is installed through the test build's seam and its host started; a
// call is put to it through the router, and to the channel of the host itself where the code the page reported matters. A recording
// provider of WEB3_SCORE_0_1 stands where a nested call lands and tells what the browser handed it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-inbound-channel.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { reportedLog } from '../support/report-log-support.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { NODE_ADDRESSES } from '../apps/integrations/node-pages/eth-site.mjs'
import { CONSUMER, ETH, HOP_MS, SCORE, launchNode, seam, toldBy, until } from './channel-support.js'
import type { NodeRun } from './channel-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
const BROWSER_DEADLINE_MS = 1_500
const ASKER_LEFT_MS = 500
/** The page learns of a withdrawn call within this, however busy the machine is. */
const PAGE_HEARS_MS = 4_000
const ASKER = 'internal:browser'
const READONLY = 'ETH_NET_0_1_READONLY'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const balance = (address: string): { code: string, fn: string, args: string[] } => ({ code: ETH, fn: 'getBalance', args: [address] })

async function aborted (run: NodeRun, count: number): Promise<Awaited<ReturnType<NodeRun['pageState']>>['aborted'] | undefined> {
  return await until(async () => {
    const { aborted: seen } = await run.pageState()
    return seen.length >= count ? seen : undefined
  }, PAGE_HEARS_MS)
}

it('a call is answered by the page over the channel, carries its depth and deadline, ends when the browser or the asker gives up, and a request the page makes inside it serves the same chain one level deeper', async () => {
  await runPhase('inbound-channel', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[inbound-channel] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const run = await launchNode({ recordScores: true })
    try {
      const known = await run.routed({ ...balance(NODE_ADDRESSES.known), timeoutMs: 15_000 })
      check(`a call is answered by the page: its balance from the static chain map (${JSON.stringify(known)})`, known.ok && known.value === '0x2a')
      const count = await run.routed({ code: ETH, fn: 'getTransactionCount', args: [NODE_ADDRESSES.known] })
      check(`an integer answer keeps its type (${JSON.stringify(count)})`, count.ok && count.value === 7)

      const handed = await run.routed({ ...balance(NODE_ADDRESSES.context), parentDepth: 0 })
      const handedKeys = (await run.pageState()).handed
      check(`the page is handed a depth, a deadline, a signal, a use, a progress and a prove, and nothing else (${JSON.stringify([handed, handedKeys])})`,
        handed.ok && toldBy(handed.value) === 'depth=1' && handedKeys.length === 1 && handedKeys[0]?.join() === 'deadlineAt,depth,progress,prove,signal,use')

      const refused = await run.viaChannel(balance(NODE_ADDRESSES.refuse))
      const notAnAddress = await run.viaChannel(balance('not an address'))
      check(`a function that throws invalid reaches the channel as invalid (${JSON.stringify([refused, notAnAddress])})`, !refused.ok && refused.code === 'invalid' && !notAnAddress.ok && notAnAddress.code === 'invalid')
      const asked = await run.routed(balance(NODE_ADDRESSES.refuse))
      check(`and the asker is told unavailable (${JSON.stringify(asked)})`, !asked.ok && asked.code === 'unavailable')
      const READ = ['chainId', 'blockNumber', 'getBalance', 'getTransactionCount', 'getCode', 'getStorageAt', 'call', 'estimateGas', 'gasPrice', 'maxPriorityFeePerGas', 'feeHistory', 'getBlock', 'getTransaction', 'getTransactionReceipt', 'getLogs', 'getProof']
      const attempts = await Promise.all([
        ['a code its declaration does not provide', { code: 'BTC_NET_0_1', names: ['getUTXOs'] }],
        ['a function the module does not define', { code: READONLY, names: [...READ, 'notAFunction'] }],
        ['a function of the code the implementation lacks', { code: READONLY, names: READ.filter((name) => name !== 'getLogs') }],
        ['a function of a group the browser answers itself', { code: READONLY, names: [...READ, 'sendRawTransaction'] }]
      ].map(async ([name, request]) => [name, await run.tryProvide(request as { code: string, names: string[] })] as const))
      check(`provide refuses invalid for each of: ${attempts.map(([name]) => name).join('; ')} (${JSON.stringify(attempts)})`, attempts.every(([, code]) => code === 'invalid'))

      const startedAt = Date.now()
      const slow = await run.routed({ ...balance(NODE_ADDRESSES.slow), timeoutMs: BROWSER_DEADLINE_MS })
      check(`a slow reply times out at the browser's deadline, not the page's (${JSON.stringify(slow)})`, !slow.ok && slow.code === 'timeout' && slow.ms >= BROWSER_DEADLINE_MS - HOP_MS - 100 && slow.ms < BROWSER_DEADLINE_MS + 2_000)
      const withdrawn = await aborted(run, 1)
      check(`the page's signal fires at that deadline (${JSON.stringify(withdrawn)})`, withdrawn !== undefined && withdrawn[0]?.address === NODE_ADDRESSES.slow && withdrawn[0].depth === 1 && withdrawn[0].at >= startedAt + BROWSER_DEADLINE_MS - HOP_MS - 100)

      const left = await Promise.all([
        run.routed({ ...balance(NODE_ADDRESSES.slow), timeoutMs: 20_000, leaveAfterMs: ASKER_LEFT_MS }),
        until(async () => (await run.pageState()).started.length >= 2 ? true : undefined, PAGE_HEARS_MS)
      ])
      check(`an asker that leaves ends the call as closed, long before its deadline (${JSON.stringify(left[0])})`, !left[0].ok && left[0].code === 'closed' && left[0].ms < PAGE_HEARS_MS)
      const heard = await aborted(run, 2)
      check(`and the page's signal fires too (${JSON.stringify(heard)})`, heard !== undefined && heard.length >= 2)

      const before = (await run.scoreCalls()).length
      const dead = Date.now()
      const nested = await run.routed({ ...balance(NODE_ADDRESSES.nested), onBehalfOf: CONSUMER, parentDepth: 0, timeoutMs: 8_000 })
      const [score] = (await run.scoreCalls()).slice(before)
      const page = await run.pageState()
      check(`a request made inside the call is answered (${JSON.stringify(nested)})`, nested.ok && toldBy(nested.value) === 'nested:ok:3')
      check(`it reaches WEB3_SCORE_0_1 as the integration, for whom the chain serves, one level deeper (${JSON.stringify(score)})`,
        score?.fn === 'websiteScore' && score.address === 'example.test' && score.caller === run.node && score.onBehalfOf === CONSUMER && score.depth === 2)
      const handedDeadline = page.nested.at(-1)?.deadlineAt
      check(`with the time the call has left, less one hop (${String(score?.deadlineAt)} against ${String(handedDeadline)})`,
        handedDeadline !== undefined && score !== undefined && score.deadlineAt === handedDeadline - HOP_MS && Math.abs(handedDeadline - (dead + 8_000)) < 2_000)

      const own = await run.routed(balance(NODE_ADDRESSES.own))
      const [ownScore] = (await run.scoreCalls()).slice(-1)
      check(`a request the page makes on its own behalf is a fresh call: depth 1, no one to serve (${JSON.stringify([own, ownScore])})`,
        own.ok && toldBy(own.value) === 'own:ok:3' && ownScore?.caller === run.node && ownScore.onBehalfOf === undefined && ownScore.depth === 1)

      const deeper = (await run.scoreCalls()).length
      const third = await run.routed({ ...balance(NODE_ADDRESSES.nested), onBehalfOf: CONSUMER, parentDepth: 2 })
      const fourth = await run.routed({ ...balance(NODE_ADDRESSES.nested), onBehalfOf: CONSUMER, parentDepth: 3 })
      const reached = (await run.scoreCalls()).slice(deeper)
      check(`the fourth level is allowed and the fifth is refused as limit, and never reaches the provider (${JSON.stringify([third, fourth, reached.map((call) => call.depth)])})`,
        third.ok && toldBy(third.value) === 'nested:ok:3' && fourth.ok && toldBy(fourth.value) === 'nested:limit' && reached.length === 1 && reached[0]?.depth === 4)

      const waiting = run.routed({ ...balance(NODE_ADDRESSES.nestedSlow), onBehalfOf: CONSUMER, timeoutMs: 20_000, leaveAfterMs: 2_500 })
      const tracked = await until(async () => {
        const list = await run.tracked()
        return list.some((call) => call.caller === run.node && call.code === SCORE) ? list : undefined
      }, PAGE_HEARS_MS)
      check(`while a nested call waits, the status line is told whom the chain serves (${JSON.stringify(tracked)})`,
        tracked?.some((call) => call.caller === run.node && call.onBehalfOf === CONSUMER && call.code === SCORE) === true && tracked.some((call) => call.caller === ASKER && call.onBehalfOf === CONSUMER && call.code === ETH))
      const ended = await waiting
      check(`the asker leaving ends the outer call (${JSON.stringify(ended)})`, !ended.ok && ended.code === 'closed')
      const slowScore = await until(async () => {
        const calls = (await run.scoreCalls()).filter((call) => call.address === 'slow.example')
        return calls.length > 0 && calls.every((call) => call.aborted) ? calls : undefined
      }, PAGE_HEARS_MS)
      check(`and withdraws the request the page made inside it (${JSON.stringify(slowScore)})`, slowScore !== undefined)
      const idle = await until(async () => (await run.tracked()).length === 0 ? true : undefined, PAGE_HEARS_MS)
      check('and the browser is waiting for no one', idle === true)
      const again = await run.routed({ ...balance(NODE_ADDRESSES.nested), onBehalfOf: CONSUMER })
      check(`so the next request of that chain is not held back by the one withdrawn (${JSON.stringify(again)})`, again.ok && toldBy(again.value) === 'nested:ok:3')

      void run.routed({ ...balance(NODE_ADDRESSES.nestedSlow), onBehalfOf: CONSUMER, timeoutMs: 20_000 })
      const open = await until(async () => (await run.scoreCalls()).filter((call) => call.address === 'slow.example' && !call.aborted).length > 0 ? true : undefined, PAGE_HEARS_MS)
      await seam(run.app, 'end', run.node)
      const gone = await until(async () => (await run.scoreCalls()).filter((call) => call.address === 'slow.example').every((call) => call.aborted) ? true : undefined, PAGE_HEARS_MS)
      check('a host that exits withdraws every request it had out', open === true && gone === true)
      const afterExit = await run.viaChannel(balance(NODE_ADDRESSES.known))
      const fresh = await run.pageState()
      check(`and the next call starts a new host with a page of its own that is answered (${JSON.stringify([afterExit, fresh])})`, afterExit.ok && afterExit.value === '0x2a' && fresh.started.length === 0 && fresh.nested.length === 0)

      // What a developer reads in orivon://report of the calls that failed: the code each ended with, and the browser's own words for a deadline it enforced, one line each. This node is an installed integration, not a
      // folder loaded for testing, so the words its page gave are not in the log (e2e-unpacked-integration.test.ts reads them for a folder): what a resolver refuses with may hold a name the person looked up.
      const heardLines = await reportedLog(run.app, findChrome(run.app), (lines) => lines.some((line) => /getBalance failed \(timeout\)/.test(line)))
      const ofCalls = heardLines.filter((line) => line.includes('[integration-host]') && /\.getBalance failed \(/.test(line))
      const lineWith = (words: string): string | undefined => ofCalls.find((line) => line.endsWith(words))
      const ofThrown = ofCalls.filter((line) => line.includes('failed (invalid)'))
      check(`the report's log has a line for each call of a function that threw on purpose, ending at the code and with none of the messages (${JSON.stringify(ofCalls)})`, ofThrown.length >= 2 && ofThrown.every((line) => line.endsWith('failed (invalid)')))
      check('and it holds neither message the page gave', !heardLines.some((line) => line.includes('this address is refused') || line.includes('not an address')))
      check('and for a call the browser ended at its deadline, in the browser\'s own words', lineWith('failed (timeout): the integration did not answer before the call\'s deadline') !== undefined)
      check(`a line names the integration by its principal and the code the page provided (${ofCalls[0] ?? ''})`, ofCalls.length >= 3 && ofCalls.every((line) => /\[integration-host\] integration:https:\/\/\S+ \w+\.getBalance failed \(\w+\)(: .+)?$/.test(line.slice(line.indexOf('[integration-host]')))))
      check('and an asker that left, which is no failure of the page, wrote none', !ofCalls.some((line) => line.includes('(closed)')))
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)
