// Gnosis Chain's light client, the build Orivon ships, over answers recorded from the chain (test/fixtures/gnosis-chain/answers.json) and served again one at a time: first
// whole, then with a single field of one answer changed. The client's clock stands at the instant of the recording (`pinGnosisClock`), so the checks that depend on the
// time (the checkpoint's age, the slot an update was signed in, how old the newest block may be) run against that instant, and a spec at the end shows the same answers
// refused under a clock set past the checkpoint's age. Each changed answer must have been served to the client, and the client must have refused it in the words its vector names: a test that
// changed nothing, or whose changed answer nobody asked for, throws before it asserts anything. It needs the three files of the build (gnosis-replay-support.ts, gnosisBuild).
import { afterEach, describe, expect, it } from 'vitest'
import { GNOSIS_ENDPOINTS } from '../../../../main/verifier/endpoints.js'
import { CHAIN_PARAMS } from '../../chain-params.js'
import { NO_CHECKPOINT } from '../../checkpoint-protocol.js'
import { answerEthRpc } from '../../eth-rpc.js'
import { DIRECT_LIGHT_CLIENT_PACE } from '../../pace.js'
import type { EthSource } from '../../eth-rpc.js'
import type { EthRpcReply, FromHost } from '../../protocol.js'
import type { LightClient } from '../../service.js'
import { BUILD_REQUIRED, GnosisReplay, NO_BUILD, executionKey, gnosisBuild, loadAnswers } from '../../../../../test/support/gnosis-replay-support.ts'
import type { RecordedAnswers } from '../../../../../test/support/gnosis-replay-support.ts'
import { TAMPER_VECTORS, readRequest, tamper } from '../../../../../test/support/gnosis-tamper-vectors.ts'
import type { ReadName } from '../../../../../test/support/gnosis-tamper-vectors.ts'
import { pinGnosisClock, resetHeliosClock } from '../clock.js'
import { startHeliosLightClient } from '../light-client.js'

const build = gnosisBuild()
const SYNC_WAIT_MS = 30_000
/** How far past the recording the clock is set to show its checkpoint refused: an hour beyond the age Helios allows, so the result does not depend on when the recording was made. */
const PAST_THE_CHECKPOINT_AGE_MS = CHAIN_PARAMS.gnosis.maxCheckpointAgeSeconds * 1000 + 60 * 60_000

let running: LightClient | undefined
afterEach(async () => {
  await running?.stop?.()
  running = undefined
  resetHeliosClock()
})

interface Started {
  readonly client: LightClient
  readonly replay: GnosisReplay
  readonly states: string[]
  /** Asks the host for a read as a page's call would be answered. */
  readonly ask: (name: ReadName, answers: RecordedAnswers) => Promise<EthRpcReply>
}

/** The production client over the replay of `answers`, with the clock pinned at `clockMs` (the instant of the recording unless another is given), until it has synced or failed. */
async function start (answers: RecordedAnswers, clockMs: number = answers.clockMs): Promise<Started> {
  const replay = new GnosisReplay(answers)
  pinGnosisClock(clockMs)
  const states: string[] = []
  const client = startHeliosLightClient(
    { executionRpcs: [...GNOSIS_ENDPOINTS.executionRpcs], consensusRpc: GNOSIS_ENDPOINTS.consensusRpc, checkpoint: NO_CHECKPOINT, network: 'gnosis', ...(build === undefined ? {} : { build }) },
    replay.fetch(),
    (message: FromHost) => { if (message.type === 'status') states.push(message.status.state === 'failed' ? `failed: ${message.status.reason}` : message.status.state) },
    'direct',
    { ...DIRECT_LIGHT_CLIENT_PACE, syncWaitMs: SYNC_WAIT_MS, startAfterMs: 0 },
    async () => answers.checkpoint
  )
  running = client
  const deadline = Date.now() + SYNC_WAIT_MS
  while (client.status().state !== 'synced' && client.status().state !== 'failed' && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50))
  const source: EthSource = { provider: client.provider, status: client.status, ccipRequest: async () => { throw new Error('no offchain lookup in a recording') }, by: 'helios' }
  const ask = async (name: ReadName, recorded: RecordedAnswers): Promise<EthRpcReply> => {
    const { method, params } = readRequest(name, recorded.reads)
    return await answerEthRpc({ kind: 'eth-rpc', network: 'gnosis', method, params } as never, source)
  }
  return { client, replay, states, ask }
}

const refusedWith = (reply: EthRpcReply): string => reply.ok ? '' : reply.reason

if (build === undefined && BUILD_REQUIRED) it('has the files of the build', () => { throw new Error(NO_BUILD) })

describe.skipIf(build === undefined)('Gnosis Chain\'s light client over answers recorded from the chain', () => {
  it('serves the recording whole, asks nothing it does not hold, and gives every read what the chain gave', async () => {
    const answers = await loadAnswers()
    const { client, replay, ask, states } = await start(answers)
    expect(client.status(), states.join(', ')).toMatchObject({ state: 'synced', block: Number(BigInt(answers.reads.expected['blockNumber'] as string)) })
    const names: ReadName[] = ['chainId', 'blockNumber', 'getBalance', 'getTransactionCount', 'getCode', 'callDecimals', 'callBalanceOf', 'getLogs', 'getLogsSplit', 'getTransactionReceipt']
    for (const name of names) {
      const reply = await ask(name, answers)
      expect(reply, name).toMatchObject({ ok: true, result: answers.reads.expected[name], ...(name === 'getLogsSplit' && { answeredBy: { pieces: 2 } }) })
    }
    // A query over more blocks than the host asks the client for at once is asked of the servers once for the whole range, and then of the client piece by piece, for each piece that holds a log.
    expect(replay.served, 'the whole range was asked of the servers').toContain(`POST ${executionKey(JSON.stringify({ method: 'eth_getLogs', params: [answers.reads.splitLogFilter] }))}`)
    for (const key of answers.reads.splitPieces) expect(replay.served, 'a piece was asked of the servers').toContain(`POST ${key}`)
    expect(replay.missed).toEqual([])
    expect(replay.served.length).toBeGreaterThan(10)
  })

  it('refuses the same recording under a clock set past its checkpoint\'s age', async () => {
    const answers = await loadAnswers()
    const { client, replay, states } = await start(answers, answers.clockMs + PAST_THE_CHECKPOINT_AGE_MS)
    expect(client.status().state, states.join(', ')).toBe('failed')
    expect(states.at(-1)).toMatch(/checkpoint is too old|too old/)
    expect(replay.served.some((key) => key.startsWith('GET /eth/v1/beacon/light_client/bootstrap/'))).toBe(true)
  })

  describe.each(TAMPER_VECTORS)('$lie', (vector) => {
    it('is served to the client and refused, in the client\'s own words, and the page is never told what the server changed', async () => {
      const recorded = await loadAnswers()
      const { answers, served } = tamper(recorded, vector)
      const { client, replay, states, ask } = await start(answers)
      if (vector.read === 'start') {
        expect(client.status().state, `${states.join(', ')}`).toBe('failed')
        expect(states.at(-1)).toMatch(vector.refusal)
        const reply = await ask('blockNumber', answers)
        expect(reply).toMatchObject({ ok: false, failure: 'unavailable' })
        expect(refusedWith(reply)).toMatch(/Helios failed/)
      } else {
        expect(client.status(), states.join(', ')).toMatchObject({ state: 'synced' })
        const reply = await ask(vector.read, answers)
        expect(reply.ok, 'the changed answer was given to the page').toBe(false)
        expect(reply).toMatchObject({ failure: vector.failure })
        expect(refusedWith(reply)).toMatch(vector.refusal)
      }
      expect(replay.served, 'the changed answer never reached the client').toContain(served)
      expect(replay.missed).toEqual([])
    }, 60_000)
  })

  it('does not notice a log left out of an answer, which is the limit the design states: logs are proven present, never complete', async () => {
    const recorded = await loadAnswers()
    const draft = structuredClone(recorded) as unknown as { execution: Record<string, { result: unknown[] }> }
    const key = Object.keys(draft.execution).find((one) => one.startsWith(`eth_getLogs [{"fromBlock":"${String(recorded.reads.logFilter['fromBlock'])}","toBlock":"${String(recorded.reads.logFilter['toBlock'])}"`))!
    draft.execution[key]!.result.shift()
    const { ask, replay } = await start(draft as unknown as RecordedAnswers)
    const reply = await ask('getLogs', recorded)
    expect(reply).toMatchObject({ ok: true })
    expect((reply as { result: unknown[] }).result).toHaveLength((recorded.reads.expected['getLogs'] as unknown[]).length - 1)
    expect(replay.served).toContain(`POST ${key}`)
  })

  it('tells the page the proven receipt and not a field a server changed in the receipt it was asked for', async () => {
    const recorded = await loadAnswers()
    const draft = structuredClone(recorded) as unknown as { execution: Record<string, { result: Record<string, string> }> }
    const key = Object.keys(draft.execution).find((one) => one.startsWith('eth_getTransactionReceipt'))!
    const lied = draft.execution[key]!.result
    const real = lied['gasUsed']!
    lied['gasUsed'] = '0x1'
    const { ask, replay } = await start(draft as unknown as RecordedAnswers)
    const reply = await ask('getTransactionReceipt', recorded)
    expect(reply).toMatchObject({ ok: true, result: recorded.reads.expected['getTransactionReceipt'] })
    expect((reply as { result: { gasUsed: string } }).result.gasUsed).toBe(real)
    expect(replay.served).toContain(`POST ${key}`)
  })
})
