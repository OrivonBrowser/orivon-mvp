import { describe, expect, it, vi } from 'vitest'
import { createAgentReads } from '../../agent-floor/reads.js'
import type { ComposedQuestion, ReadAnswer } from '../../agent-floor/reads.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createIpfsProvider } from '../builtin-providers/ipfs.js'
import { createSwarmProvider } from '../builtin-providers/swarm.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standard-router.js'

const NOW = 1_000_000
const AGENT = 'integration:https://agent.example#helper'
const OTHER = 'integration:https://other.example#helper'
const SITE = 'https://bisq.eth'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SHOWN_CID = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const HEX = 'cd'.repeat(32)
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }

function rig (parties: ServedParties, answer: ReadAnswer = 'allow') {
  const asked: ComposedQuestion[] = []
  const reads = createAgentReads({ now: () => NOW, builtIn: () => false, ask: async (question) => { asked.push(question); return answer } })
  const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? parties : undefined, routedApp: () => false, isAgent: (principal) => principal === AGENT, agentReads: reads }
  const bytes = new Uint8Array([1, 2, 3])
  const verifier = { verifierIpfsGet: vi.fn(async () => ({ ok: true, bytes })), verifierSwarmGet: vi.fn(async () => ({ ok: true, bytes })) } as unknown as BuiltinVerifier & { verifierIpfsGet: ReturnType<typeof vi.fn>, verifierSwarmGet: ReturnType<typeof vi.fn> }
  return { asked, reads, verifier, ipfs: createIpfsProvider(verifier, env), swarm: createSwarmProvider(verifier, env), bytes }
}

async function failure (promise: Promise<unknown>): Promise<{ code: string, message: string }> {
  try {
    await promise
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
  throw new Error('the call was answered')
}

/** Every read the two providers answer, by the code and the function: the references an agent would send out. */
const READS: ReadonlyArray<{ readonly name: string, readonly code: string, readonly fn: string, readonly provider: 'ipfs' | 'swarm', readonly reference: string, readonly verifier: 'verifierIpfsGet' | 'verifierSwarmGet' }> = [
  { name: 'IPFS_0_1 get', code: 'IPFS_0_1', fn: 'get', provider: 'ipfs', reference: CID, verifier: 'verifierIpfsGet' },
  { name: 'IPFS_0_2 get', code: 'IPFS_0_2', fn: 'get', provider: 'ipfs', reference: CID, verifier: 'verifierIpfsGet' },
  { name: 'IPFS_0_1 stat', code: 'IPFS_0_1', fn: 'stat', provider: 'ipfs', reference: CID, verifier: 'verifierIpfsGet' },
  { name: 'IPFS_0_2 stat', code: 'IPFS_0_2', fn: 'stat', provider: 'ipfs', reference: CID, verifier: 'verifierIpfsGet' },
  { name: 'SWARM_0_1 get', code: 'SWARM_0_1', fn: 'get', provider: 'swarm', reference: HEX, verifier: 'verifierSwarmGet' },
  { name: 'SWARM_0_2 get', code: 'SWARM_0_2', fn: 'get', provider: 'swarm', reference: HEX, verifier: 'verifierSwarmGet' }
]

describe.each(READS)('$name for an AI agent', ({ code, fn, provider, reference, verifier }) => {
  const call = async (r: ReturnType<typeof rig>, path?: string): Promise<unknown> => await r[provider].call(code, fn, path === undefined ? [reference] : [reference, path], ctx)

  it('asks about a reference the agent composed, in full, and sends nothing to the network before the answer', async () => {
    const r = rig({ caller: AGENT, sender: 4 })
    await call(r, 'docs/index.html')
    const scheme = provider === 'ipfs' ? 'ipfs' : 'bzz'
    expect(r.asked).toEqual([{ caller: AGENT, kind: provider, shown: `${scheme}://${reference}/docs/index.html`, target: provider === 'ipfs' ? 'the IPFS network' : 'the Swarm network', sender: 4 }])
    expect(r.verifier[verifier]).toHaveBeenCalledTimes(1)
  })

  it('answers the call\'s ordinary refusal, and asks the network nothing, when the person refuses', async () => {
    const r = rig({ caller: AGENT }, 'refuse')
    expect(await failure(call(r))).toEqual({ code: 'denied', message: 'this call is not allowed' })
    expect(r.verifier[verifier]).not.toHaveBeenCalled()
  })

  it('reads without a question a reference the agent was shown, in any spelling, and asks about the same reference with another path', async () => {
    const r = rig({ caller: AGENT })
    r.reads.heard(AGENT, { code: 'NAMES_0_2', fn: 'resolve' }, { records: [{ type: provider === 'ipfs' ? 'ipfs' : 'bzz', value: `${provider === 'ipfs' ? 'ipfs' : 'bzz'}://${reference}/docs/index.html` }] })
    await call(r, '/docs/index.html')
    expect(r.asked).toEqual([])
    await call(r)
    expect(r.asked, 'the bare reference was written inside the longer one').toEqual([])
    await call(r, 'docs/other.html')
    expect(r.asked).toHaveLength(1)
  })

  it('asks about a reference composed on behalf of an agent when the chain serves one, and asks nothing for a caller no agent serves', async () => {
    const chained = rig({ caller: OTHER, onBehalfOf: AGENT })
    await call(chained)
    expect(chained.asked).toHaveLength(1)
    for (const parties of [{ caller: OTHER }, { caller: SITE }, { caller: OTHER, onBehalfOf: SITE }]) {
      const other = rig(parties)
      await call(other, 'any/path')
      expect(other.asked, JSON.stringify(parties)).toEqual([])
      expect(other.verifier[verifier]).toHaveBeenCalledTimes(1)
    }
  })

  it('leaves a reference the node would refuse without a request to be refused, and asks nothing about it', async () => {
    const r = rig({ caller: AGENT })
    await r[provider].call(code, fn, ['not-a-reference'], ctx).catch(() => undefined)
    expect(r.asked).toEqual([])
  })
})

describe('a reference shown to the agent by an answer of the browser', () => {
  it('is read once as a content id that came as a CID of another version, and as hex or as the CID a Swarm reference is also written as', async () => {
    const r = rig({ caller: AGENT })
    r.reads.heard(AGENT, { code: 'IPFS_0_2', fn: 'add' }, { cid: SHOWN_CID })
    r.reads.heard(AGENT, { code: 'SWARM_0_2', fn: 'upload' }, { reference: HEX.toUpperCase() })
    await r.ipfs.call('IPFS_0_2', 'get', [SHOWN_CID], ctx)
    await r.swarm.call('SWARM_0_2', 'get', [HEX], ctx)
    expect(r.asked).toEqual([])
  })
})
