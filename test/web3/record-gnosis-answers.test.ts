// Records the answers of Gnosis Chain's real servers that test/fixtures/gnosis-chain/answers.json holds, by running the light client Orivon ships against them.
// Run by hand, and only when the recording has to be made again (a new build of the light client that asks other questions, or a new fork of the chain); no CI
// run records anything. It needs the network, and the files of the build in resources/gnosis-light-client (or ORIVON_GNOSIS_LIGHT_CLIENT_DIR):
//
//   ORIVON_RECORD_GNOSIS=1 npx vitest run --config test/vitest.e2e.config.ts test/web3/record-gnosis-answers.test.ts
//
// The client's clock is pinned to the slot after the newest update's signature, and the two routes that move with the chain (the finality and optimistic updates) are
// fetched once and served from then on, so every question the client asks about the chain is about one head and the recording is of one moment.
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NotFoundAnswer, fetchAgreedCheckpoint } from '../../src/main/verifier/checkpoint-fetch.js'
import { GNOSIS_ENDPOINTS } from '../../src/packages/helios/integration/endpoints.js'
import { CHAIN_PARAMS } from '../../src/packages/helios/integration/chain-params.js'
import { answerEthRpc } from '../../src/packages/helios/integration/eth-rpc.js'
import { FIRST_PIECE_BLOCKS } from '../../src/packages/helios/integration/log-reads.js'
import type { WebFetch } from '../../src/protocols/verifier-host/egress.js'
import { CLIENT_FACTORIES } from '../../src/protocols/verifier-host/light-client/client-factories.js'
import type { ClientFactory } from '../../src/protocols/verifier-host/light-client/client-factories.js'
import { pinGnosisClock, resetHeliosClock } from '../../src/protocols/verifier-host/light-client/clock.js'
import { startHeliosLightClient } from '../../src/protocols/verifier-host/light-client/light-client.js'
import { DIRECT_LIGHT_CLIENT_PACE } from '../../src/protocols/verifier-host/pace.js'
import { NO_CHECKPOINT } from '../../src/protocols/verifier-host/checkpoint-protocol.js'
import type { FromHost } from '../../src/protocols/verifier-host/protocol.js'
import { gnosisNodeFactory } from '../support/gnosis-node-build.js'
import { bodyText, executionKey } from '../support/gnosis-replay-support.js'
import type { RecordedAnswers, RecordedResponse } from '../support/gnosis-replay-support.js'

const RECORD = process.env['ORIVON_RECORD_GNOSIS'] === '1'
const OUTPUT = resolve(import.meta.dirname, '../fixtures/gnosis-chain/answers.json')
/** Wrapped xDAI, whose `Transfer` events are in nearly every block. */
const WXDAI = '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d'
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const DECIMALS = '0x313ce567'
const BALANCE_OF = '0x70a08231'
/** How many blocks the log query that is checked in pieces may span, the shortest tried first: past the first piece (`FIRST_PIECE_BLOCKS`) and no more than four times it beyond, so the host asks the client exactly twice. */
const SPLIT_SPANS = [40, 60, 80] as const
/** The most logs the recipient of that query may have taken in the stretch, each of them in a block the recording keeps whole. */
const MOST_SPLIT_LOGS = 6
/** The routes that change with every slot. */
const MOVING = ['/eth/v1/beacon/light_client/finality_update', '/eth/v1/beacon/light_client/optimistic_update', '/eth/v1/beacon/headers/finalized']

const live = globalThis.fetch

/** A JSON-RPC answer as the recording keeps it: whatever the call's id was, the replay gives the id of the call it answers. */
function withoutId (answer: unknown): unknown {
  const { id: _id, jsonrpc: _jsonrpc, ...rest } = answer as Record<string, unknown>
  return rest
}

async function liveJson (url: string): Promise<{ readonly status: number, readonly headers: Record<string, string>, readonly body: unknown }> {
  const response = await live(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const version = response.headers.get('eth-consensus-version')
  if (version !== null) headers['eth-consensus-version'] = version
  return { status: response.status, headers, body: await response.json() }
}

describe.skipIf(!RECORD)('the recording of Gnosis Chain\'s answers', () => {
  it('records one moment of the chain as the light client asks about it', async () => {
    const consensusRpc = GNOSIS_ENDPOINTS.consensusRpc
    const params = CHAIN_PARAMS.gnosis
    // The moving routes, once.
    const moving = new Map<string, Awaited<ReturnType<typeof liveJson>>>()
    for (const path of MOVING) moving.set(path, await liveJson(`${consensusRpc}${path}`))
    const optimistic = moving.get('/eth/v1/beacon/light_client/optimistic_update')?.body as { data: { signature_slot: string } }
    const clockMs = (params.genesisSeconds + Number(optimistic.data.signature_slot) * params.secondsPerSlot) * 1000 + 2_000

    const consensus: Record<string, RecordedResponse> = {}
    const execution: Record<string, unknown> = {}
    const getJson = async (url: string): Promise<unknown> => {
      const path = url.slice(url.indexOf('/eth/'))
      const answer = moving.get(path) ?? await liveJson(url).catch((error: unknown) => { console.log(`[record] ${url} failed: ${String(error)}`); throw error })
      if (answer.status === 404) throw new NotFoundAnswer(`${url} answered 404`)
      consensus[path] ??= answer
      return answer.body
    }
    const outcome = await fetchAgreedCheckpoint(getJson as never, GNOSIS_ENDPOINTS.checkpointBeaconApis, consensusRpc, Math.floor(clockMs / 1000), { chain: params, deadlineMs: 10_000 })
    if (!outcome.ok) throw new Error(`no checkpoint: ${outcome.problem}`)
    const checkpoint = outcome.checkpoint.root

    const recording: WebFetch = async (url, init) => {
      const method = init?.method ?? 'GET'
      if (method === 'GET') {
        const path = url.slice(url.indexOf('/eth/'))
        const answer = moving.get(path) ?? await liveJson(url)
        consensus[path] ??= answer
        return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers })
      }
      const text = bodyText(init?.body)
      const response = await live(url, { ...init, signal: AbortSignal.timeout(20_000) })
      const answer = await response.text()
      const parsed = JSON.parse(answer) as { error?: unknown } | unknown[]
      const failed = Array.isArray(parsed) ? parsed.some((one) => (one as { error?: unknown }).error !== undefined) : parsed.error !== undefined
      if (response.ok && !failed) {
        const stripped = Array.isArray(parsed) ? parsed.map(withoutId) : withoutId(parsed)
        execution[executionKey(text)] ??= stripped
      }
      return new Response(answer, { status: response.status, headers: { 'content-type': 'application/json' } })
    }

    // The host has no client of its own for the chain: the recording runs the build from its files, as the Helios package's page does in the browser.
    ;(CLIENT_FACTORIES as unknown as Record<string, ClientFactory | undefined>)['gnosis'] = gnosisNodeFactory()
    pinGnosisClock(clockMs)
    const states: string[] = []
    const client = startHeliosLightClient(
      {
        executionRpcs: [...GNOSIS_ENDPOINTS.executionRpcs],
        consensusRpc,
        checkpoint: NO_CHECKPOINT,
        network: 'gnosis'
      },
      recording,
      (message: FromHost) => { if (message.type === 'status') states.push(message.status.state) },
      'direct',
      { ...DIRECT_LIGHT_CLIENT_PACE, syncWaitMs: 90_000, startAfterMs: 0 },
      async () => checkpoint
    )
    try {
      const deadline = Date.now() + 90_000
      while (client.status().state !== 'synced' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250))
      expect(client.status(), `the client did not sync (${states.join(',')})`).toMatchObject({ state: 'synced' })
      const source = { provider: client.provider, status: client.status, ccipRequest: async (): Promise<never> => { throw new Error('no offchain lookup in a recording') }, by: 'helios' as const }
      const ask = async (method: string, params: readonly unknown[]): Promise<unknown> => {
        const reply = await answerEthRpc({ kind: 'eth-rpc', network: 'gnosis', method, params } as never, source)
        if (!reply.ok) throw new Error(`${method} was refused: ${reply.failure} ${reply.reason}`)
        return reply.result
      }
      const head = Number(BigInt(await ask('eth_blockNumber', []) as string))
      // The newest few blocks that hold a Transfer of WXDAI: the logs of a window that small are a few receipts.
      let logs: { transactionHash: string, topics: string[] }[] = []
      let filter: Record<string, unknown> = {}
      for (const span of [1, 2, 3, 5]) {
        filter = { fromBlock: `0x${(head - span).toString(16)}`, toBlock: `0x${head.toString(16)}`, address: [WXDAI], topics: [TRANSFER] }
        logs = await ask('eth_getLogs', [filter]) as typeof logs
        if (logs.length >= 2) break
      }
      expect(logs.length, 'no Transfer of WXDAI in the newest blocks').toBeGreaterThan(0)
      const holder = `0x${logs[0]!.topics[2]!.slice(26)}`
      const transactionHash = logs[0]!.transactionHash
      // A wider query, checked in pieces. It asks for the Transfers one recipient took, a recipient with a log on each side of the first piece's end and the fewest in all, so that
      // the recording keeps the blocks of a few logs and not of every Transfer in forty blocks, and so that a page can ask for it (a topic position holds one hash or none). An
      // unchecked query over the window only picks who to ask for; every log the client returns for the query is checked against the chain as in any other read.
      let splitFilter: Record<string, unknown> | undefined
      for (const span of SPLIT_SPANS) {
        const splitFrom = head - span + 1
        const firstPieceEnd = splitFrom + FIRST_PIECE_BLOCKS - 1
        const picked = await live(GNOSIS_ENDPOINTS.executionRpcs[0]!, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [{ fromBlock: `0x${splitFrom.toString(16)}`, toBlock: `0x${head.toString(16)}`, address: [WXDAI], topics: [TRANSFER] }] }),
          signal: AbortSignal.timeout(20_000)
        })
        const wideWindow = ((await picked.json()) as { result?: { topics: string[], blockNumber: string }[] }).result ?? []
        const sides = new Map<string, { first: number, last: number }>()
        for (const log of wideWindow) {
          const recipient = log.topics[2]!
          const seen = sides.get(recipient) ?? { first: 0, last: 0 }
          if (Number(BigInt(log.blockNumber)) <= firstPieceEnd) seen.first += 1
          else seen.last += 1
          sides.set(recipient, seen)
        }
        const both = [...sides.entries()].filter(([, seen]) => seen.first > 0 && seen.last > 0).sort(([, x], [, y]) => (x.first + x.last) - (y.first + y.last))
        const best = both[0]
        if (best !== undefined && best[1].first + best[1].last <= MOST_SPLIT_LOGS) {
          splitFilter = { fromBlock: `0x${splitFrom.toString(16)}`, toBlock: `0x${head.toString(16)}`, address: [WXDAI], topics: [TRANSFER, null, best[0]] }
          break
        }
      }
      if (splitFilter === undefined) throw new Error(`no recipient took a Transfer of WXDAI on each side of the first piece's end, and at most ${String(MOST_SPLIT_LOGS)} in all, in the newest ${String(SPLIT_SPANS.at(-1))} blocks: record again`)
      const keysBefore = new Set(Object.keys(execution))
      const split = await answerEthRpc({ kind: 'eth-rpc', network: 'gnosis', method: 'eth_getLogs', params: [splitFilter] } as never, source)
      if (!split.ok) throw new Error(`the wide log query was refused: ${split.failure} ${split.reason}`)
      expect(split.answeredBy.pieces, 'the wide log query was not checked in two pieces').toBe(2)
      // The host asks the servers for the whole range once before it asks the client for any piece, so the recording holds that answer under the request's own key, which is not a piece.
      const wholeRange = `eth_getLogs ${JSON.stringify([splitFilter])}`
      expect(Object.keys(execution), 'the servers were asked for the whole range').toContain(wholeRange)
      const splitPieces = Object.keys(execution).filter((key) => key.startsWith('eth_getLogs') && !keysBefore.has(key) && key !== wholeRange)
      expect(splitPieces, 'the client asked the server for each piece once').toHaveLength(2)
      const expected: Record<string, unknown> = {
        chainId: await ask('eth_chainId', []),
        blockNumber: await ask('eth_blockNumber', []),
        getBalance: await ask('eth_getBalance', [WXDAI, 'latest']),
        getTransactionCount: await ask('eth_getTransactionCount', [WXDAI, 'latest']),
        getCode: await ask('eth_getCode', [WXDAI, 'latest']),
        callDecimals: await ask('eth_call', [{ to: WXDAI, data: DECIMALS }, 'latest']),
        callBalanceOf: await ask('eth_call', [{ to: WXDAI, data: `${BALANCE_OF}${'0'.repeat(24)}${holder.slice(2)}` }, 'latest']),
        getLogs: logs,
        getLogsSplit: split.result,
        getTransactionReceipt: await ask('eth_getTransactionReceipt', [transactionHash])
      }
      const answers: RecordedAnswers = {
        format: 'gnosis-answers/1',
        recordedAt: new Date().toISOString(),
        clockMs,
        checkpoint,
        reads: { address: WXDAI, holder, head, logFilter: filter, splitLogFilter: splitFilter, splitPieces, transactionHash, expected },
        consensus,
        execution
      }
      const lines = Object.entries(answers).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`)
      await writeFile(OUTPUT, `{\n${lines.join(',\n')}\n}\n`)
      console.log(`[record] ${String(Object.keys(consensus).length)} beacon answers, ${String(Object.keys(execution).length)} execution answers, head ${String(head)}, ${String(logs.length)} logs, clock ${new Date(clockMs).toISOString()}`)
      console.log(`[record] ${JSON.stringify(Object.keys(consensus).map((path) => path.slice(0, 90)))}`)
      console.log(`[record] ${JSON.stringify(Object.keys(execution).map((key) => key.slice(0, 90)))}`)
    } finally {
      await client.stop?.()
      resetHeliosClock()
    }
  }, 240_000)
})
