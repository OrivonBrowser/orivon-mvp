import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../../broker/errors.js'
import { topLevel } from '../../../../standards/call-context.js'
import type { StandardModule } from '../../../../standards/module-format.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import { moduleJson } from '../../../../standards/tests/module-fixture.js'
import { LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW, LOG_RANGE_TOO_WIDE } from '../../integration/eth-rpc-params.js'
import type { EthRpcReply } from '../../integration/eth-rpc.js'
import type { BuiltinEnvironment } from '../../../../main/standards/builtin-providers/environment.js'
import { createChainStandIn } from '../fixture-node.js'
import type { NodeAsk } from '../fixture-node.js'
import { createLogReadCounts } from '../../integration/log-read-counts.js'
import type { LogReadChain, LogReadOutcome, NoteLogRead } from '../../integration/log-read-counts.js'
import { LOG_RANGE_LARGE_WORDS, LOG_RANGE_SLOW_WORDS, LOG_RANGE_WORDS, logRefusalWords, pageLimitWords } from '../../../../main/standards/page-words.js'
import { createStandardRouter } from '../../../../main/standards/standard-router.js'
import type { CodeProvider, ProviderContext } from '../../../../main/standards/standard-router.js'

/** The stand-in over a mocked ask, the way a verifier's request for a read used to be handed to it. */
type BuiltinVerifier = { readonly verifierEthRpc: NodeAsk }
const createEthNetProvider = (verifier: BuiltinVerifier, env: BuiltinEnvironment, note?: NoteLogRead): ReturnType<typeof createChainStandIn> => createChainStandIn(verifier.verifierEthRpc, env, note)

const SITE = 'https://bisq.eth'
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const filter = { fromBlock: '0x0', toBlock: '0x1000' }

const refused = (reason: string): EthRpcReply => ({ ok: false, failure: 'refused', reason })
const answered = (pieces?: number): EthRpcReply => ({ ok: true, result: [], answeredBy: { provider: 'helios', proven: true, ...(pieces === undefined ? {} : { pieces }) } })
const wide = refused(`eth_getLogs: ${LOG_RANGE_TOO_WIDE} 1024 blocks; ask a smaller range of blocks`)
const slow = refused(`eth_getLogs: ${LOG_RANGE_TOO_SLOW}; ask a smaller range of blocks`)
const large = refused(`eth_getLogs: ${LOG_RANGE_TOO_LARGE}; ask a smaller range of blocks`)

function verifierOf (ask: () => Promise<EthRpcReply>): BuiltinVerifier {
  const unused = (): never => { throw new Error('unexpected request') }
  return { verifierEthRpc: vi.fn(ask), verifierIpfsGet: vi.fn(unused), verifierIpfsPins: vi.fn(unused), verifierNameRecords: vi.fn(unused) } as never
}

const outcome = async (promise: Promise<unknown>): Promise<{ code: string, message: string } | 'resolved'> => {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
}

describe('the words a page reads for a log query that cannot be answered', () => {
  it('are one wording for each of the three refusals, and each asks for a smaller range of blocks', () => {
    expect(logRefusalWords(`eth_getLogs: ${LOG_RANGE_TOO_WIDE} 1024 blocks`)).toBe(LOG_RANGE_WORDS)
    expect(logRefusalWords(`eth_getLogs: ${LOG_RANGE_TOO_SLOW}; ask a smaller range of blocks`)).toBe(LOG_RANGE_SLOW_WORDS)
    expect(logRefusalWords(`eth_getLogs: ${LOG_RANGE_TOO_LARGE}; ask a smaller range of blocks`)).toBe(LOG_RANGE_LARGE_WORDS)
    expect(logRefusalWords('eth_getLogs: address is not an address')).toBeUndefined()
    for (const words of [LOG_RANGE_WORDS, LOG_RANGE_SLOW_WORDS, LOG_RANGE_LARGE_WORDS]) expect(words).toContain('ask a smaller range of blocks')
  })

  it('are passed on only when a limit says exactly them', () => {
    expect(pageLimitWords(fail('limit', LOG_RANGE_SLOW_WORDS))).toBe(LOG_RANGE_SLOW_WORDS)
    expect(pageLimitWords(fail('limit', `${LOG_RANGE_SLOW_WORDS} from 0xabc`))).toBeUndefined()
    expect(pageLimitWords(fail('limit', 'the server at https://rpc.example said no'))).toBeUndefined()
    expect(pageLimitWords('not an error')).toBeUndefined()
    expect(pageLimitWords(undefined)).toBeUndefined()
  })
})

describe.each([
  ['ethereum', 'ETH_NET_0_1', (verifier: BuiltinVerifier, env: BuiltinEnvironment, note?: NoteLogRead): CodeProvider => createEthNetProvider(verifier, env, note)],
  ['gnosis', 'GNOSIS_NET_0_1', (verifier: BuiltinVerifier, env: BuiltinEnvironment, note?: NoteLogRead): CodeProvider => createEthNetProvider(verifier, env, note)]
] as const)('a log query of the %s provider', (chain: LogReadChain, code, make) => {
  function setup (ask: () => Promise<EthRpcReply>) {
    const counts = createLogReadCounts()
    const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }
    return { provider: make(verifierOf(ask), env, counts.note), counts }
  }

  it('is a limit with the words that ask for a smaller range, for a range too wide, too slow to check or too large to hold', async () => {
    for (const [reply, words] of [[wide, LOG_RANGE_WORDS], [slow, LOG_RANGE_SLOW_WORDS], [large, LOG_RANGE_LARGE_WORDS]] as const) {
      const { provider } = setup(async () => reply)
      expect(await outcome(provider.call(code, 'getLogs', [filter], ctx))).toEqual({ code: 'limit', message: words })
    }
  })

  it('is invalid for any other refusal, and its message names neither the host\'s reason nor a server', async () => {
    const { provider } = setup(async () => refused('eth_getLogs: address 0x00000000000000000000000000000000000000aa is not an address'))
    expect(await outcome(provider.call(code, 'getLogs', [filter], ctx))).toEqual({ code: 'invalid', message: 'the request was refused' })
  })

  it('is counted by how it ended, on this chain only, and never by what was asked', async () => {
    const replies: EthRpcReply[] = [answered(), answered(), answered(3), wide, slow, slow, large, { ok: false, failure: 'unavailable', reason: 'the light client is off' }, { ok: false, failure: 'unverifiable', reason: 'a log did not match' }]
    let next = 0
    const { provider, counts } = setup(async () => replies[next++] as EthRpcReply)
    for (let i = 0; i < replies.length; i++) await outcome(provider.call(code, 'getLogs', [filter], ctx))
    const mine: Record<LogReadOutcome, number> = { answered: 2, split: 1, tooWide: 1, tooSlow: 2, tooLarge: 1, failed: 2 }
    const none: Record<LogReadOutcome, number> = { answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 }
    expect(counts.read()).toEqual({ ethereum: chain === 'ethereum' ? mine : none, gnosis: chain === 'gnosis' ? mine : none })
  })

  it('is counted as failed when the host does not answer, and a read of another kind is not counted', async () => {
    const silent = setup(async () => { throw new Error('the verifier host did not answer') })
    await outcome(silent.provider.call(code, 'getLogs', [filter], ctx))
    expect(silent.counts.read()[chain].failed).toBe(1)
    const balance = setup(async () => ({ ok: true, result: '0x1', answeredBy: { provider: 'helios', proven: true } }))
    await outcome(balance.provider.call(code, 'getBalance', ['0x00000000000000000000000000000000000000aa'], ctx))
    expect(balance.counts.read()[chain]).toEqual({ answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 })
  })

  it('answers when no counter is given', async () => {
    const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }
    const provider = make(verifierOf(async () => answered()), env)
    expect(await provider.call(code, 'getLogs', [filter], ctx)).toEqual([])
  })
})

describe('what the router tells a page of a log query that was refused', () => {
  const NET = 'BTC_NET_0_1'
  const never = new AbortController().signal

  async function told (error: Error): Promise<{ code: string, message: string }> {
    const provider: CodeProvider = { id: 'p', name: 'p', where: 'here', codes: [NET], call: async () => { throw error } }
    const router = createStandardRouter({
      registry: createStandardRegistry([moduleJson() as StandardModule]).asView(),
      providers: { providersFor: () => [provider], coreFor: () => [] },
      now: Date.now
    })
    const result = await outcome(router.forBroker.call({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] as unknown[] }, never))
    if (result === 'resolved') throw new Error('the call was answered')
    return result
  }

  it('passes on the words that ask for a smaller range, under the code limit', async () => {
    for (const words of [LOG_RANGE_WORDS, LOG_RANGE_SLOW_WORDS, LOG_RANGE_LARGE_WORDS]) expect(await told(fail('limit', words))).toEqual({ code: 'limit', message: words })
  })

  it('gives any other limit the one wording every limit has, and never lets a provider\'s own words through', async () => {
    expect(await told(fail('limit', 'https://rpc.example/key-1234 refused'))).toEqual({ code: 'limit', message: 'too many calls' })
    expect(await told(fail('invalid', LOG_RANGE_SLOW_WORDS))).toEqual({ code: 'invalid', message: 'the answer does not have the declared shape' })
  })
})
